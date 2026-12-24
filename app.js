const settings = window.TANDEM_TEST;
const $ = id => document.getElementById(id);
const storage = { get(key) { try { return localStorage.getItem('tandem-test-' + key); } catch { return null; } }, set(key, value) { try { localStorage.setItem('tandem-test-' + key, value); } catch {} } };
const fragment = new URLSearchParams(location.hash.slice(1));
if (fragment.get('code')) { storage.set('invite', fragment.get('code')); history.replaceState(null, '', location.pathname); }
$('invite').value = storage.get('invite') || '';
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
if (standalone) $('install').textContent = 'Приложение уже открыто с экрана «Домой». Можно проверять пуши.';
const isiOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const status = message => { $('push-status').textContent = message; };
let device;
try { device = JSON.parse(storage.get('device')); } catch {}
const enableActions = () => { $('send').disabled = !device; $('schedule').disabled = !device; };
enableActions();
const registration = 'serviceWorker' in navigator ? navigator.serviceWorker.register('./sw.js', { scope: './' }).then(() => navigator.serviceWorker.ready) : Promise.reject(new Error('Нет поддержки Service Worker'));
registration.catch(() => {});

async function request(url, options = {}, type = 'json') {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal, cache: 'no-store' });
    if (!response.ok) {
      let data; try { data = await response.json(); } catch {}
      throw new Error(data?.error || 'Ответ сервера: ' + response.status);
    }
    return await response[type]();
  } catch (error) { if (error.name === 'AbortError') throw new Error('Ответ не пришёл за 20 секунд'); throw error; }
  finally { clearTimeout(timer); }
}
// Text/plain JSON is a CORS-safelisted request: no extra OPTIONS round trip.
// The server still checks the invitation or the individual device token.
const api = (action, data = {}) => request(settings.url + '/functions/v1/tandem-preflight', { method: 'POST', credentials: 'omit', headers: { 'content-type': 'text/plain;charset=UTF-8' }, body: JSON.stringify({ action, invite: $('invite').value.trim(), ...data }) });
function renderCheck(label, text, good) {
  const li = document.createElement('li'); li.textContent = label + ': ' + text;
  if (good !== undefined) li.className = good ? 'ok' : 'fail';
  $('checks').appendChild(li); return li;
}
async function checkConnection() {
  $('check').disabled = true; $('checks').replaceChildren();
  const tests = [
    ['GitHub Pages', async () => {
      const buffer = await request('./bundle-check.txt', {}, 'arrayBuffer');
      const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buffer)), n => n.toString(16).padStart(2, '0')).join('');
      if (buffer.byteLength !== settings.bytes || digest !== settings.sha256) throw new Error('Файл загрузился не полностью');
      return 'файл приложения загружен целиком';
    }],
    ['Вход', async () => { await request(settings.url + '/auth/v1/health', { headers: { apikey: settings.key } }); return 'доступен'; }],
    ['База задач', async () => {
      const rows = await request(settings.url + '/rest/v1/preflight_health?select=status', { headers: { apikey: settings.key } });
      if (rows?.[0]?.status !== 'ready') throw new Error('Нет ответа базы'); return 'тестовая запись прочитана';
    }],
    ['Сервер уведомлений', async () => {
      if ($('invite').value.trim()) { const r = await api('key'); if (!r.publicKey) throw new Error('Нет настроек'); return 'подключение проверено'; }
      const r = await request(settings.url + '/functions/v1/tandem-preflight'); if (!r.ok) throw new Error('Нет ответа'); return 'доступен';
    }],
  ];
  await Promise.all(tests.map(async ([name, run]) => {
    const li = renderCheck(name, 'проверяем…'); const start = performance.now();
    try { const text = await run(); li.className = 'ok'; li.textContent = name + ': ' + text + ' · ' + ((performance.now() - start) / 1000).toFixed(1) + ' с'; }
    catch (error) { li.className = 'fail'; li.textContent = name + ': ' + error.message; }
  }));
  $('check').disabled = false;
}
$('check').onclick = checkConnection;
$('invite').oninput = () => storage.set('invite', $('invite').value.trim());
$('enable').onclick = async () => {
  if (isiOS && !standalone) { status('Сначала добавьте сайт на экран «Домой» и откройте с его иконки.'); return; }
  if (!('Notification' in window) || !('PushManager' in window)) { status('Этот браузер не поддерживает пуши. На iPhone нужен iOS 16.4 или новее и запуск с экрана «Домой».'); return; }
  if (!$('invite').value.trim()) { status('Вставьте код проверки из сообщения.'); return; }
  $('enable').disabled = true;
  let step = 'Разрешение уведомлений';
  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') throw new Error('Разрешите уведомления в настройках iPhone для «Тандем · тест».');
    step = 'Получение настроек уведомлений';
    status('1/3. Получаем настройки уведомлений…');
    const { publicKey } = await api('key');
    const key = Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    step = 'Подключение к сервису уведомлений iPhone';
    status('2/3. Подключаем сервис уведомлений iPhone…');
    const sw = await registration;
    const sub = await sw.pushManager.getSubscription() || await sw.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    step = 'Сохранение подключения на сервере';
    status('3/3. Сохраняем подключение…');
    device = await api('register', { subscription: sub.toJSON() });
    storage.set('device', JSON.stringify(device)); enableActions();
    status('Уведомления подключены. Нажмите «Проверить пуш сейчас».');
  } catch (error) { status(step + ': ' + error.message); }
  finally { $('enable').disabled = false; }
};
async function pushAction(action, button) {
  button.disabled = true;
  try {
    const result = await api(action, device);
    status(action === 'schedule' ? 'Готово. Сейчас закройте приложение и заблокируйте экран. Ждите уведомление 1–2 минуты.' : result.accepted ? 'Сервис принял пуш. Проверьте уведомления на iPhone.' : 'Сервис не принял пуш. Код ответа: ' + result.providerStatus);
  } catch (error) { status(error.message); }
  finally { button.disabled = false; }
}
$('send').onclick = () => pushAction('send', $('send'));
$('schedule').onclick = () => pushAction('schedule', $('schedule'));
checkConnection();

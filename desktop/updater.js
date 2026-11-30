// 자동 업데이트: 웹 주소(package.json의 updateUrl)에서 최신 HTML을 받아 내 컴퓨터에 보관하고,
// 다음 실행부터(또는 "지금 적용"을 누르면 바로) 그 사본을 연다. 인터넷이 없으면 마지막으로 받은 사본,
// 그것도 없으면 앱에 들어 있는 원본을 연다. 열리는 주소는 언제나 file:// 이라 저장해 둔 설정·최근 작업은 그대로.
const { app, net, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const pkg = require('./package.json');

const URL = (pkg.updateUrl || '').trim();
const MARK = pkg.updateMark || '<title>';           // 받은 파일이 진짜 툴 HTML인지 확인할 문자열
const dir = () => path.join(app.getPath('userData'), 'web');
const cacheFile = () => path.join(dir(), 'index.html');
const metaFile = () => path.join(dir(), 'meta.json');
const bundled = path.join(__dirname, 'index.html');
const sha = b => crypto.createHash('sha256').update(b).digest('hex');

function readMeta() { try { return JSON.parse(fs.readFileSync(metaFile(), 'utf8')); } catch { return {}; } }

// 열 파일 고르기: 앱 버전이 바뀌었으면(새로 설치) 옛 사본은 버리고 앱 원본부터
function pickFile() {
  const m = readMeta();
  if (m.appVersion !== app.getVersion()) { try { fs.rmSync(dir(), { recursive: true, force: true }); } catch {} return bundled; }
  return fs.existsSync(cacheFile()) ? cacheFile() : bundled;
}

function valid(buf) {
  if (buf.length < 50000) return false;               // 오류 페이지 등 너무 작은 파일 거르기
  const s = buf.toString('utf8');
  return s.includes(MARK) && s.includes('class="menubar"') && /<\/(script|html)>\s*$/i.test(s); // 끝까지 다 받았는지
}

// 백그라운드로 새 버전 확인. 바뀌었으면 저장하고 onNew() 호출
async function check(onNew) {
  if (!URL) return;
  try {
    const r = await net.fetch(URL + (URL.includes('?') ? '&' : '?') + 't=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) return;
    const buf = Buffer.from(await r.arrayBuffer());
    if (!valid(buf)) return;
    const h = sha(buf);
    const cur = fs.existsSync(cacheFile()) ? sha(fs.readFileSync(cacheFile())) : sha(fs.readFileSync(bundled));
    if (h === cur) return;
    fs.mkdirSync(dir(), { recursive: true });
    fs.writeFileSync(cacheFile() + '.tmp', buf);
    fs.renameSync(cacheFile() + '.tmp', cacheFile());
    fs.writeFileSync(metaFile(), JSON.stringify({ appVersion: app.getVersion(), hash: h, at: new Date().toISOString() }));
    onNew && onNew();
  } catch (e) { console.warn('update check failed:', e && e.message); }
}

// 창에 연결: 사본(또는 원본)을 열고, 새 버전을 받으면 지금 적용할지 물음
function attach(win, appName) {
  win.loadFile(pickFile());
  check(async () => {
    if (win.isDestroyed()) return;
    const r = await dialog.showMessageBox(win, {
      type: 'info', buttons: ['지금 적용', '다음에 실행할 때'], defaultId: 1, cancelId: 1,
      message: appName + ' 새 버전을 받았어요',
      detail: '지금 적용하면 화면을 다시 불러와요. 저장하지 않은 작업이 있으면 먼저 저장한 뒤 적용하세요.'
    });
    if (r.response === 0 && !win.isDestroyed()) win.loadFile(cacheFile());
  });
}

module.exports = { attach, check, pickFile };

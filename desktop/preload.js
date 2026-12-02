const { contextBridge, ipcRenderer } = require('electron');
// 탐색기·Finder에서 .efl을 더블클릭해 열 때: 화면이 받을 준비가 될 때까지 모아 둠
let openCb = null; const openQ = [];
ipcRenderer.on('ember:open-file', (_e, f) => { if (openCb) openCb(f); else openQ.push(f); });
contextBridge.exposeInMainWorld('emberDesktop', {
  save: (name, data) => ipcRenderer.invoke('ember:save', name, data),
  // 프로젝트 저장: file(경로)이 있으면 그 파일에 덮어쓰기, 없으면 위치를 물음 → { status, path, name }
  saveAt: (file, name, data) => ipcRenderer.invoke('ember:save-at', file || null, name, data),
  // 프로젝트 열기: 파일 고르기 → { path, name, text } (취소면 null)
  openProject: () => ipcRenderer.invoke('ember:open'),
  // OS에서 연 파일 받기: cb({ path, name, text })
  onOpenFile: cb => { if (typeof cb !== 'function') return; openCb = cb; openQ.splice(0).forEach(f => cb(f)); },
  // 업데이트 확인(앱 재시작 없이): 최신 HTML을 받아 두고 { ready, version, error } / 적용하면 화면만 다시 불러옴
  checkUpdate: () => ipcRenderer.invoke('ember:update-check'),
  applyUpdate: () => ipcRenderer.invoke('ember:update-apply'),
  appVersion: (() => { try { return ipcRenderer.sendSync('ember:version'); } catch (_) { return ''; } })(),
  platform: process.platform
});

// 앱 안의 메뉴(파일·편집…)를 읽어서 시스템 메뉴 막대용 구조로 보냄. 상태가 바뀌면 다시 보냄
const menus = () => [...document.querySelectorAll('.menubar .menu')];
function scan() {
  const data = menus().map((m, i) => {
    const top = m.querySelector('.menu-top'), list = m.querySelector('.menu-list');
    const items = [...(list ? list.children : [])].map((e, j) => {
      if (e.getAttribute('role') === 'separator') return { sep: true };
      if (e.tagName !== 'BUTTON' || e.hidden) return null;
      const sp = e.querySelector(':scope>span'), k = e.querySelector('kbd');
      return { at: [i, j], label: (sp || e).textContent.trim(), key: k ? k.textContent.trim() : '',
        check: e.hasAttribute('aria-checked') ? e.getAttribute('aria-checked') === 'true' : null, disabled: !!e.disabled };
    }).filter(Boolean);
    return { label: top ? top.textContent.trim() : '', items };
  });
  ipcRenderer.send('ember:menu', data);
}
let t = 0;
const later = () => { clearTimeout(t); t = setTimeout(scan, 80); };
window.addEventListener('DOMContentLoaded', () => {
  const bar = document.querySelector('.menubar');
  if (!bar) return;
  scan();
  new MutationObserver(later).observe(bar, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['aria-checked', 'disabled', 'hidden'] });
});
ipcRenderer.on('ember:menu-click', (_e, at) => {
  const m = menus()[at[0]], el = m && m.querySelector('.menu-list').children[at[1]];
  if (el) el.click();
});

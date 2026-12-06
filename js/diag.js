// 畫面高度檢測：只讀取並顯示瀏覽器回報的高度，不儲存、不傳送任何資料。
const out = document.getElementById('out');
const hOf = (id) => Math.round(document.getElementById(id).getBoundingClientRect().height);
function show() {
  const rows = [
    ['innerHeight', window.innerHeight],
    ['visualViewport', window.visualViewport ? Math.round(window.visualViewport.height) : '—'],
    ['clientHeight', document.documentElement.clientHeight],
    ['fixed 高度', hOf('fixed')],
    ['100dvh', hOf('dvh')],
    ['100lvh', hOf('lvh')],
    ['100svh', hOf('svh')],
    ['100vh', hOf('vh')],
    ['screen.height', screen.height],
    ['捲動位置', Math.round(window.scrollY)],
  ];
  out.replaceChildren(...rows.map(([k, v]) => { const d = document.createElement('div'); const b = document.createElement('b'); b.textContent = k; d.append(b, String(v)); return d; }));
}
show();
setInterval(show, 250);
window.addEventListener('resize', show);
window.addEventListener('scroll', show, { passive: true });

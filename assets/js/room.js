/*
 * Room 화면 공통 동작: 테마 버튼, 메뉴, 읽기 진행 막대, 모바일 목차, 홈 장면.
 * 검색은 search.js, 코드 복사와 데스크톱 목차는 Chirpy 스크립트가 맡는다.
 */
import { readRatio } from './progress.js'

const root = document.documentElement
const $ = (s) => document.querySelector(s)
const dark = () => root.dataset.bsTheme === 'dark'

/* ── 테마: Chirpy의 Theme 클래스에 맡겨 Mermaid·방명록도 함께 바뀌게 한다 ── */
const themeBtn = $('#room-theme')
const paintTheme = () => themeBtn?.setAttribute('aria-pressed', String(dark()))
themeBtn?.addEventListener('click', () => Theme.update(dark() ? 'light' : 'dark'))
const follow = () => {
  let t = null
  try { t = localStorage.getItem('theme') } catch { return }
  if ((t === 'light' || t === 'dark') && t !== root.dataset.bsTheme) Theme.update(t)
}
addEventListener('storage', (e) => { if (e.key === 'theme') follow() })
addEventListener('pageshow', (e) => { if (e.persisted) follow() })
paintTheme()

/* ── 다이어그램: 글자를 읽을 수 있는 크기까지만 줄이고, 더 좁으면 옆으로 넘겨 본다 ── */
const content = $('.content')
if (content?.querySelector('.mermaid, .language-mermaid')) {
  const narrow = matchMedia('(max-width: 767px)')
  const fit = () => {
    for (const svg of content.querySelectorAll('.mermaid > svg')) {
      const min = Math.round(svg.viewBox.baseVal.width * (narrow.matches ? 0.7 : 0.5)) + 'px'
      if (svg.style.minWidth !== min) svg.style.minWidth = min
    }
  }
  new MutationObserver(fit).observe(content, { childList: true, subtree: true })
  narrow.addEventListener('change', fit)
  fit()
}

/* ── 좁은 화면 메뉴: 여닫기는 Chirpy, 여기서는 Esc와 상태 표시만 보탠다 ── */
const menuBtn = $('#sidebar-trigger')
const menuOpen = () => document.body.hasAttribute('sidebar-display')
new MutationObserver(() => menuBtn?.setAttribute('aria-expanded', String(menuOpen()))).observe(document.body, { attributes: true, attributeFilter: ['sidebar-display'] })
addEventListener('keydown', (e) => { if (e.key === 'Escape' && menuOpen()) { menuBtn.click(); menuBtn.focus() } })
$('#sidebar')?.addEventListener('click', (e) => { if (e.target.closest('a') && menuOpen()) menuBtn.click() })

/* ── 링크 복사 ── */
for (const b of document.querySelectorAll('.room-copy')) {
  const label = b.querySelector('span')
  const text = label.textContent
  b.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(location.href.split('#')[0]); label.textContent = '복사했습니다' } catch { label.textContent = '복사하지 못했습니다' }
    setTimeout(() => { label.textContent = text }, 1800)
  })
}

/* ── 글: 읽기 진행 막대와 모바일 목차 ── */
const article = $('article[data-toc]')
if (article) {
  const bar = $('.room-progress')
  const top = $('.room-top')
  let wait = 0
  const read = () => {
    wait = 0
    const r = content.getBoundingClientRect()
    bar.style.transform = `scaleX(${readRatio(r.top, r.height, top.offsetHeight, innerHeight)})`
  }
  const later = () => { wait ||= requestAnimationFrame(read) }
  addEventListener('scroll', later, { passive: true })
  addEventListener('resize', later)
  new ResizeObserver(later).observe(article) // 그림, 글꼴, 다이어그램이 늦게 와서 글 길이가 바뀔 때
  read()

  const fold = $('.room-fold')
  const heads = article.querySelectorAll('.content > h2[id]')
  if (fold && heads.length) {
    const list = fold.querySelector('ol')
    for (const h of heads) {
      const a = document.createElement('a')
      a.href = `#${encodeURIComponent(h.id)}`
      a.textContent = (h.querySelector('span') ?? h).textContent
      a.addEventListener('click', () => { fold.open = false })
      const li = document.createElement('li')
      li.append(a)
      list.append(li)
    }
    fold.querySelector('b').textContent = String(heads.length).padStart(2, '0')
    fold.hidden = false
  }
  // 상단 메뉴 높이만큼 현재 위치 판정을 내린다
  addEventListener('load', () => {
    if (matchMedia('(min-width: 1200px)').matches && window.tocbot && $('#toc')) {
      window.tocbot.refresh({ tocSelector: '#toc', contentSelector: '.content', ignoreSelector: '[data-toc-skip]', headingSelector: 'h2, h3, h4', orderedList: false, scrollSmooth: false, headingsOffset: 112 })
    }
  })
}

/* ── 홈 글 목록: 처음부터 보이는 글은 CSS 가 띄우고, 아래쪽 글은 화면에 들어올 때 한 번만 띄운다 ── */
const rows = document.querySelectorAll('.posts ol > li > a')
if (rows.length && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  let first = true
  const seen = new IntersectionObserver((entries) => {
    entries.filter((e) => e.isIntersecting).forEach((e, i) => {
      seen.unobserve(e.target)
      if (!first) e.target.animate([{ opacity: 0, translate: '0 12px' }, { opacity: 1, translate: '0 0' }], { duration: 450, delay: i * 60, easing: 'ease-out', fill: 'backwards' })
    })
    first = false
  })
  for (const row of rows) seen.observe(row)
}

/* ── 홈 장면 ── */
const box = $('.scene')
let player
if (box) import('./room-scene.js').then(({ RoomScene }) => {
  const theme = () => (dark() ? 'night' : 'day')
  const btn = $('.scene-btn')
  const skip = $('.scene-skip')
  player = new RoomScene(box, {
    scene: 'b',
    theme: theme(),
    base: box.dataset.base,
    intro: takeIntro(box.dataset.portfolio),
    onChange({ state, paused }) {
      const stopped = paused || state === 'still'
      btn.classList.toggle('stopped', stopped)
      btn.setAttribute('aria-label', stopped ? '애니메이션 재생' : '애니메이션 일시 정지')
      skip.hidden = state !== 'intro' || paused
    }
  })
  btn.addEventListener('click', () => player.toggle())
  skip.addEventListener('click', () => player.skip())
  new MutationObserver(() => player.setTheme(theme())).observe(root, { attributes: true, attributeFilter: ['data-bs-theme'] })
  box.parentElement.classList.add('ready')
}).catch(() => {
  // 플레이어를 받지 못했거나 시작하지 못했다. 같은 자리에 CSS 로 정지 그림만 깔고, 재생 버튼은 ready 가 없어 숨은 채로 둔다
  player?.destroy()
  box.innerHTML = '<div class="scene-frame"></div><div class="scene-shade"></div>'
  box.classList.add('fallback')
})
new MutationObserver(paintTheme).observe(root, { attributes: true, attributeFilter: ['data-bs-theme'] })

/* 본편을 재생할 때: 포트폴리오에서 건너왔거나, 이 탭에서 블로그 홈을 처음 열었을 때 */
function takeIntro(portfolio) {
  if (box.dataset.page !== '1') return false
  const key = 'room-seen-blog'
  let seen = false
  try {
    seen = sessionStorage.getItem(key) === '1'
    sessionStorage.setItem(key, '1')
  } catch { /* 저장소가 막혀 있으면 처음 방문으로 본다 */ }
  const nav = performance.getEntriesByType('navigation')[0]
  if (nav && nav.type !== 'navigate') return false
  if (!seen) return true
  if (!document.referrer) return false
  const from = new URL(document.referrer)
  const home = new URL(portfolio)
  // 운영에서는 출처가 같으므로 블로그 경로 밖에서 온 경우만 포트폴리오로 본다
  return from.origin === location.origin ? !from.pathname.startsWith(box.dataset.blog) : from.origin === home.origin
}

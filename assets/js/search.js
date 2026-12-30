/*
 * 검색 결과 그리기와 검색창 키보드 동작.
 * 찾는 일은 Simple-Jekyll-Search(CDN), 검색창을 여닫는 일은 Chirpy 스크립트가 맡는다.
 * 색인은 assets/js/data/search.json 이고, 다이어그램 원문은 ⟦ ⟧ 로 감싸 두었다(찾을 수는 있고 발췌에는 나오지 않는다).
 */

const SIZE = 200 // 발췌 길이
const LEAD = 24 // 검색어 앞에 남기는 길이. 휴대폰에서도 두 줄 안에 검색어가 보이게 짧게 둔다

/** 본문에서 검색어 주변을 잘라 낸다. 제목이나 태그에서만 찾은 글은 본문 앞부분을 준다 */
export function excerpt(content, query) {
  const text = content.replace(/⟦[^⟧]*⟧|[⟦⟧]/g, ' ').replace(/\s+/g, ' ').trim()
  const low = text.toLowerCase()
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)

  // 검색어가 통째로 이어진 곳을 먼저 보고, 없으면 단어가 가장 많이 모인 곳을 고른다
  let at = 0
  let most = 0
  for (const w of [words.join(' '), ...words]) {
    const i = low.indexOf(w)
    if (i < 0) continue
    const around = low.slice(Math.max(0, i - LEAD), i - LEAD + SIZE)
    const n = words.filter((x) => around.includes(x)).length
    if (n > most) { most = n; at = i }
  }

  // 단어 중간에서 자르지 않도록 가까운 빈칸으로 옮긴다
  let from = Math.max(0, at - LEAD)
  if (from) {
    const gap = text.indexOf(' ', from)
    if (gap >= 0 && gap < at) from = gap + 1
  }
  let to = Math.min(text.length, from + SIZE)
  if (to < text.length) {
    const gap = text.lastIndexOf(' ', to)
    if (gap > to - 40) to = gap
  }
  const cut = text.slice(from, to).replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, '')
  return (from ? '…' : '') + cut + (to < text.length ? '…' : '')
}

/** 라이브러리가 결과를 innerHTML 로 넣으므로 글자는 모두 이스케이프한다 */
export const escape = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

/** 템플릿의 {이름} 자리에 넣을 HTML */
export function fill(prop, value, query) {
  if (prop === 'content') return escape(excerpt(value ?? '', query))
  if (prop === 'categories') return value ? `<span class="room-hit__cat">${escape(value)}</span>` : ''
  if (prop === 'tags') return value ? value.split(',').map((t) => `<span class="room-hit__tag">${escape(t.trim())}</span>`).join('') : ''
  return escape(value)
}

/* 링크는 제목에만 걸고 누르는 영역은 CSS 로 결과 전체까지 넓힌다. 화면 낭독기가 제목만 링크 이름으로 읽는다 */
const TEMPLATE = `
  <article class="room-hit">
    <div class="room-hit__meta">{categories}{tags}</div>
    <h2 class="room-hit__title"><a class="room-hit__link" href="{url}">{title}</a></h2>
    <p class="room-hit__excerpt">{content}</p>
  </article>`

/** 여러 번 불러도 진행 중인 일은 하나만 둔다. 성공하면 그 결과를 계속 쓰고, 실패하면 다음에 부를 때 새로 한다 */
export function once(run) {
  let job = null
  return () => (job ??= run().catch((e) => { job = null; throw e }))
}

export function start() {
  const input = document.getElementById('search-input')
  const results = document.getElementById('search-results')
  const cancel = document.getElementById('search-cancel')
  const trigger = document.getElementById('search-trigger')
  const opened = () => cancel.offsetParent !== null // 닫혀 있으면 null
  const say = (html) => { results.innerHTML = html && `<p class="room-hit__empty" role="status">${html}</p>` }

  // 색인이 커서(gzip 약 270KB) 검색을 열 때 받는다.
  // 라이브러리에 주소를 넘기면 받기에 실패해도 알 수 없어서, 직접 받아 확인한 뒤 넘긴다. 라이브러리는 이때 한 번만 입력창에 연결된다
  const load = once(async () => {
    const res = await fetch(new URL('data/search.json', import.meta.url), { signal: AbortSignal.timeout(30000) })
    const json = res.ok && await res.json()
    if (!Array.isArray(json)) throw new Error(`검색 색인 ${res.status}`)
    const search = SimpleJekyllSearch({
      searchInput: input,
      resultsContainer: results,
      json,
      searchResultTemplate: TEMPLATE,
      noResultsText: `<p class="room-hit__empty">${escape(results.dataset.empty)}</p>`,
      templateMiddleware: (prop, value) => fill(prop, value, input.value)
    })
    say('')
    if (input.value) search.search(input.value) // 받는 동안 입력한 검색어
  })

  // 금방 받으면 안내가 번쩍이지 않게 잠시 기다렸다가 보여 준다. 그사이 닫았으면 아무것도 하지 않는다
  let ready = false
  const open = async () => {
    if (ready) return
    const wait = setTimeout(() => { if (opened()) say('검색 데이터를 불러오고 있습니다.') }, 300)
    try {
      await load()
      ready = true
    } catch {
      if (opened()) say('검색 데이터를 불러오지 못했습니다. <button type="button">다시 시도</button>')
    } finally {
      clearTimeout(wait)
    }
  }
  trigger?.addEventListener('click', open)
  results.addEventListener('click', (e) => {
    if (!e.target.closest('.room-hit__empty button')) return
    say('')
    input.focus()
    open()
  })

  // Chirpy 가 검색창을 닫은 뒤: 남은 검색어를 지우고 처음 누른 버튼으로 포커스를 돌려준다
  cancel.addEventListener('click', () => {
    input.value = ''
    trigger?.focus()
  })
  // Esc 는 검색어를 먼저 지우고, 비어 있으면 닫는다. 한글을 조합하는 중에는 입력기에 맡긴다
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.isComposing || !opened()) return
    e.preventDefault()
    if (!input.value) { cancel.click(); return }
    input.value = ''
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.focus()
  })
}

if (typeof document !== 'undefined') start()

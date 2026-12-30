/* 실행: node --test tools/test/blog.test.mjs  (설치할 것 없음) */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterEach, mock, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { readRatio } from '../../assets/js/progress.js'
import { excerpt, fill, start } from '../../assets/js/search.js'
import { compare, publicPosts, readPost } from '../posts.mjs'

const long = `${'앞부분 문장입니다. '.repeat(60)}여기서 @Transactional 을 붙이면 프록시가 생긴다. ${'뒷부분 문장입니다. '.repeat(60)}`

test('발췌: 검색어 주변을 짧게 자르고 잘린 쪽에 말줄임표를 붙인다', () => {
  const s = excerpt(long, '@transactional')
  assert.match(s, /^….*@Transactional 을 붙이면.*…$/)
  assert.ok(s.length >= 150 && s.length <= 250, String(s.length))
  assert.ok(s.indexOf('@Transactional') <= 25)
})
test('발췌: 본문에 없으면 앞부분을 보여 준다', () => {
  assert.match(excerpt(long, '제목에만있는말'), /^앞부분 문장입니다\..*…$/)
  assert.equal(excerpt('짧은 글', 'x'), '짧은 글')
  assert.equal(excerpt('', 'x'), '')
})
test('발췌: 여러 단어는 함께 나오는 곳을 고른다', () => {
  assert.match(excerpt(`Redis 소개. ${'가나다 '.repeat(100)}캐시로 Redis 를 쓴다. ${'라마바 '.repeat(100)}`, '캐시 redis'), /캐시로 Redis/)
})
test('발췌: 정규식 특수문자, 공백, 다이어그램 원문', () => {
  assert.match(excerpt('a.*b $& (x) [y]', '.*'), /a\.\*b \$&/)
  assert.equal(excerpt('줄\n\n바꿈   정리', '줄'), '줄 바꿈 정리')
  const s = excerpt('앞 글 ⟦flowchart LR A --> B⟧ 뒤 글 ⟧', 'flowchart')
  assert.equal(s, '앞 글 뒤 글')
})
test('발췌: 이모지를 반으로 자르지 않는다', () => {
  assert.ok(excerpt(`${'😀'.repeat(300)}찾기${'😀'.repeat(300)}`, '찾기').isWellFormed())
})
test('결과에 넣는 글자는 모두 이스케이프한다', () => {
  for (const prop of ['title', 'url', 'categories', 'tags', 'content']) assert.doesNotMatch(fill(prop, '<img src=x onerror="a">&', '<img'), /<img|"a"/, prop)
  assert.equal(fill('tags', 'a, b', ''), '<span class="room-hit__tag">a</span><span class="room-hit__tag">b</span>')
  assert.equal(fill('tags', '', ''), '')
})

test('읽기 진행률', () => {
  const at = (y, h = 5000) => readRatio(1000 - y, h, 80, 900) // 본문이 1000px 에서 시작하는 글을 y 만큼 내렸을 때
  assert.equal(at(0), 0)
  assert.equal(at(920), 0) // 본문 첫머리가 메뉴 바로 아래
  assert.ok(Math.abs(at(920 + 2090) - 0.5) < 0.01)
  assert.equal(at(5100), 1) // 본문 끝이 화면 아래
  assert.equal(at(9000), 1)
  assert.equal(readRatio(300, 200, 80, 900), 1) // 한 화면에 다 보이는 짧은 글
  assert.equal(readRatio(1000, 200, 80, 900), 0) // 짧지만 아직 안 보이는 글
  assert.equal(readRatio(0, 0, 80, 900), 0) // 숨은 본문
  for (const v of [NaN, undefined]) assert.equal(readRatio(0, v, 80, 900), 0)
})

test('room-scene.js 는 포트폴리오에서 만든 그대로다', () => {
  const text = readFileSync(new URL('../../assets/js/room-scene.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  const [, hash, code] = /^\/\*[\s\S]*?sha256: (\w+)\n \*\/\n([\s\S]*)$/.exec(text) ?? []
  assert.equal(hash, code && createHash('sha256').update(code).digest('hex'), '직접 고치지 말고 포트폴리오의 scene.ts 를 고친 뒤 npm run room:sync 로 다시 만든다')
})

/* ── 검색 색인 불러오기: 필요한 만큼만 흉내 낸 검색창 ── */

const tick = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
const POSTS = [{ title: '글', url: '/a/', content: 'Docker' }]
afterEach(() => { mock.timers.reset(); for (const k of ['document', 'fetch', 'SimpleJekyllSearch', 'addEventListener']) delete globalThis[k] })

function room() {
  const el = (o = {}) => Object.assign(new EventTarget(), { value: '', innerHTML: '', dataset: { empty: '없음' }, focus() {} }, o)
  const ui = { 'search-input': el(), 'search-results': el(), 'search-cancel': el({ offsetParent: null }), 'search-trigger': el() }
  const r = { made: 0, searched: [], waiting: [], input: ui['search-input'], results: ui['search-results'] }
  mock.timers.enable({ apis: ['setTimeout'] })
  globalThis.document = { getElementById: (id) => ui[id] }
  globalThis.addEventListener = () => {}
  globalThis.fetch = () => new Promise((ok, no) => r.waiting.push({ ok: (body = POSTS, status = 200) => ok({ ok: status === 200, status, json: async () => body }), no }))
  globalThis.SimpleJekyllSearch = ({ json }) => { r.made++; assert.deepEqual(json, POSTS); return { search: (q) => r.searched.push(q) } }
  r.open = () => { ui['search-cancel'].offsetParent = {}; ui['search-trigger'].dispatchEvent(new Event('click')) }
  r.close = () => { ui['search-cancel'].offsetParent = null; r.results.innerHTML = ''; ui['search-cancel'].dispatchEvent(new Event('click')) }
  start()
  return r
}

test('검색 색인: 받는 중에 여러 번 열고 닫아도 요청과 초기화는 한 번이다', async () => {
  const r = room()
  assert.equal(r.waiting.length, 0)
  r.open(); r.close(); r.open(); r.close(); r.open()
  await tick()
  assert.equal(r.waiting.length, 1)
  r.waiting[0].ok()
  await tick()
  r.close(); r.open()
  await tick()
  assert.equal(r.waiting.length, 1)
  assert.equal(r.made, 1)
})
test('검색 색인: 늦으면 안내하고, 받는 동안 입력한 검색어를 도착하면 찾는다', async () => {
  const r = room()
  r.open()
  assert.equal(r.results.innerHTML, '')
  mock.timers.tick(300)
  assert.match(r.results.innerHTML, /불러오고 있습니다/)
  r.input.value = 'Docker'
  r.waiting[0].ok()
  await tick()
  assert.equal(r.results.innerHTML, '')
  assert.deepEqual(r.searched, ['Docker'])
})
test('검색 색인: 실패하면 알리고 다시 열거나 다시 시도를 눌러 받는다', async () => {
  const r = room()
  r.open(); r.waiting[0].no(new Error('network')); await tick()
  assert.match(r.results.innerHTML, /불러오지 못했습니다.*다시 시도/)
  r.close(); r.open(); r.waiting[1].ok('점검 중', 503); await tick()
  assert.match(r.results.innerHTML, /불러오지 못했습니다/)
  mock.timers.tick(60000); await tick()
  assert.equal(r.waiting.length, 2) // 스스로 되풀이하지 않는다
  r.results.dispatchEvent(Object.defineProperty(new Event('click'), 'target', { value: { closest: () => true } }))
  r.waiting[2].ok(); await tick()
  assert.equal(r.made, 1)
  assert.equal(r.results.innerHTML, '')
})
test('검색 색인: 닫은 뒤에 끝나면 성공해도 실패해도 화면에 아무것도 넣지 않는다', async () => {
  for (const end of ['ok', 'no']) {
    const r = room()
    r.open(); r.input.value = 'Docker'; r.close()
    mock.timers.tick(300)
    r.waiting[0][end](end === 'no' ? new Error('network') : undefined)
    await tick()
    assert.equal(r.results.innerHTML, '')
    assert.deepEqual(r.searched, [])
    mock.timers.reset()
  }
})

/* ── 글 목록 검사 기준 ── */

test('공개 글: published, 미래 날짜, 숨김 글을 Jekyll 과 같게 다룬다', () => {
  const now = new Date('2026-12-30T00:00:00Z')
  const post = (head, file = '2026-01-02-a-b.md') => readPost(file, `---\n${head}\n---\n본문`, now)
  assert.deepEqual(post('title: "x"'), { path: '/posts/a-b/', hidden: false })
  assert.deepEqual(post('hidden: true'), { path: '/posts/a-b/', hidden: true })
  assert.equal(post('published: false'), null)
  assert.equal(post('date: 2026-12-30 09:00:01 +0900'), null)
  assert.notEqual(post('date: 2026-12-30 08:59:59 +0900'), null)
  assert.equal(post('title: x', '2027-01-01-later.md'), null)
  assert.equal(post('title: x', '메모.md'), null)
  assert.equal(readPost('2026-01-02-a.md', 'front matter 없음', now), null)
})
test('공개 글: 글이 늘어도 통과하고 누락, 중복, 낯선 글은 찾아낸다', () => {
  const want = publicPosts(fileURLToPath(new URL('../../_posts', import.meta.url))).map((p) => p.path)
  assert.ok(want.length > 0)
  assert.equal(new Set(want).size, want.length)
  const more = [...want, '/posts/new/']
  assert.deepEqual(compare(more, [...more].reverse()), { missing: [], extra: [], repeated: [] })
  assert.deepEqual(compare(more, want).missing, ['/posts/new/'])
  assert.deepEqual(compare(want, more).extra, ['/posts/new/'])
  assert.deepEqual(compare(want, [...want, want[0]]).repeated, [want[0]])
})

/* ── 배포 설정 ── */

test('글쓰기 지침은 배포하지 않고, 대표 그림은 1200x630 JPEG 이다', () => {
  const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url))
  const exclude = /^exclude:\r?\n((?:[ \t]+.*\r?\n)+)/m.exec(read('_config.yml'))[1]
  for (const f of ['CLAUDE.md', 'BLOG_POLICY.md', 'docs', 'tools']) assert.match(exclude, new RegExp(`- ${f}\\s`))
  const jpg = read(/^social_preview_image: \/(\S+)/m.exec(read('_config.yml'))[1])
  const at = [0xc0, 0xc2].map((m) => jpg.indexOf(Buffer.from([0xff, m, 0, 17, 8]))).find((i) => i > 0)
  assert.deepEqual([jpg.readUInt16BE(at + 7), jpg.readUInt16BE(at + 5)], [1200, 630])
})

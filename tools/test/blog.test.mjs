/* 실행: node --test tools/test/blog.test.mjs  (설치할 것 없음) */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { readRatio } from '../../assets/js/progress.js'
import { excerpt, fill } from '../../assets/js/search.js'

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

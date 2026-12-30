/**
 * 본문을 얼마나 읽었는지 0~1 로 돌려준다.
 * 본문 첫머리가 고정 메뉴 바로 아래에 오면 0, 본문 끝이 화면 아래에 닿으면 1 이다.
 * 관련 글과 푸터는 세지 않고, 한 화면에 다 들어오는 짧은 본문은 끝이 보이는 순간 1 이 된다.
 *
 * @param {number} top 본문 위쪽의 화면 기준 위치
 * @param {number} height 본문 높이. 검색 중처럼 본문이 숨어 있으면 0
 * @param {number} head 고정 메뉴 높이
 * @param {number} view 화면 높이
 */
export function readRatio(top, height, head, view) {
  if (!(height > 0)) return 0
  const left = top + height - view
  if (left <= 1) return 1 // 스크롤 위치의 소수점 오차
  const span = height - (view - head)
  return span > 0 ? Math.max(0, 1 - left / span) : 0
}

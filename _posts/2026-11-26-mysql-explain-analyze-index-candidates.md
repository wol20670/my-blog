---
layout: post
title: "인덱스 후보 다섯 개 중 두 개만 넣은 이유: EXPLAIN ANALYZE로 다시 잰 화면 쿼리"
date: 2026-11-26 12:29:00 +0900
description: "팀 프로젝트의 성능 점검용 시드(고객 3,000 · 방문 1.9만 · 예약 2만)로 주요 화면 쿼리를 쟀다. 대시보드 쿼리 하나는 19,901행을 읽고 0행을 돌려주고 있었다. 인덱스 후보 다섯 개를 데모 DB에 임시로 걸어 같은 조건으로 다시 잰 결과, 두 개만 효과가 있었고 하나는 오히려 느려졌다. 측정 방법과 넣지 않은 이유까지 정리했다."
categories: [Troubleshooting]
tags: [mysql, index, sql, explain, performance]
mermaid: true
---

## 들어가며

뷰티샵 고객관리 서비스 Keepsy는 Spring Boot · JPA · MySQL 8.4로 만들었다. 기능을 거의 다 붙였을 때 남은 비기능 요구사항이 "주요 화면이 느리지 않을 것"이었다. 그런데 개발 DB에는 데이터가 몇십 건뿐이라 어떤 쿼리든 빨랐다.

그래서 먼저 성능 점검용 시드를 만들었다. 3년 치 영업을 시간 순서대로 재생해 넣는 생성기로, 이번 측정에 쓴 규모는 이렇다.

| 테이블 | 행 수 |
| --- | --- |
| 고객 | 3,000 |
| 방문 | 19,061 |
| 예약 | 20,445 |
| 캠페인 메시지 | 약 1.03만 |
| 예측 스냅샷 | 17,197 |

인덱스를 "느릴 것 같은 곳"에 미리 거는 대신, **재서 효과가 확인된 것만 넣기**로 했다.

## 측정 방법

API 응답 시간만 보면 흔들림이 커서(같은 조건에서 두 번 재니 174ms · 125ms) 판단은 SQL 단위로 했다.

```mermaid
flowchart LR
    A[curl로 API 호출<br/>워밍업 3 + 측정 10] --> B[performance_schema<br/>digest별 실행 횟수 · 평균 시간 · 읽은 행]
    A --> C[general_log<br/>실제 값이 든 SQL 추출]
    C --> D[EXPLAIN ANALYZE]
    B --> E{읽은 행에 비해<br/>돌려준 행이 적은가?}
    D --> E
    E -->|예| F[인덱스 후보를 임시로 걸고 같은 조건으로 다시 측정]
    F --> G[효과 있으면 Flyway 마이그레이션 / 없으면 지우고 기록만]
```

`performance_schema.events_statements_summary_by_digest`는 같은 모양의 SQL을 묶어 실행 횟수, 평균 시간, 읽은 행(`SUM_ROWS_EXAMINED`)을 보여 준다. 요청 한 번에 같은 SQL이 여러 번 나가면(N+1) 여기서 바로 보인다. 이번 측정에서는 모든 SQL이 요청당 1회였다.

```sql
SELECT DIGEST_TEXT, COUNT_STAR,
       ROUND(AVG_TIMER_WAIT / 1e9, 2) AS avg_ms,
       SUM_ROWS_EXAMINED, SUM_ROWS_SENT
FROM performance_schema.events_statements_summary_by_digest
WHERE SCHEMA_NAME = 'keepsy_demo'
ORDER BY SUM_TIMER_WAIT DESC
LIMIT 20;
```

## 문제 1: 19,901행을 읽고 0행을 돌려주는 쿼리

대시보드에는 "마감 안 된 예약"(시작 시각이 지났는데 아직 확정 상태인 예약) 목록이 있다. 시드 데이터에서는 다 마감돼 있으니 결과가 0행이어야 정상이다. 그런데 이 쿼리가 **19,901행을 읽고 있었다.**

```sql
-- 모양만 단순화한 예시
SELECT ... FROM reservation
WHERE shop_id = ? AND status = 'CONFIRMED' AND start_at < ?
ORDER BY start_at;
```

`EXPLAIN ANALYZE`를 보니 기존 인덱스 `idx_reservation_staff_start`(스탭별 캘린더용)로 지난 예약 전체를 읽은 다음, `status`는 행마다 확인해서 버리고 있었다. 지난 예약은 거의 다 완료 상태라 읽은 행이 전부 버려진 것이다.

### 원인: 인덱스가 status로 좁히지 못한다

복합 인덱스는 왼쪽 칼럼부터 차례로 범위를 좁힌다. 이 쿼리는 `shop_id`와 `status`가 같음(`=`) 조건이고 `start_at`만 범위(`<`) 조건이다. 그래서 같음 조건 칼럼을 앞에, 범위 조건 칼럼을 뒤에 두면 인덱스 안에서 "이 매장 · 확정 상태 · 지금 이전" 구간만 바로 찾을 수 있다.

```sql
-- V12 마이그레이션 (기존 마이그레이션은 수정하지 않는다)
CREATE INDEX idx_reservation_shop_status_start ON reservation (shop_id, status, start_at);
```

| | 적용 전 | 적용 후 |
| --- | --- | --- |
| 읽은 행 | 19,901 | 0 |
| SQL 평균 | 14.7~14.9ms | 0.23ms |
| EXPLAIN ANALYZE | 15.5ms | 0.015ms |
| 대시보드 API 중앙값 | 29.7~33.3ms | 17.1ms |

## 문제 2: 신규 고객 수를 세려고 방문 전체를 임시 테이블로

매장 요약 화면의 "이번 달 신규 고객 수"는 고객별 첫 방문일이 이번 달인 고객을 센다. 고객별 `MIN(visit_date)`를 구하려고 매장 방문 19,061행을 임시 테이블로 묶고 있었다.

`(shop_id, customer_id, visit_date)` 인덱스가 있으면 고객별 첫 방문일을 **인덱스만 읽어서** 구할 수 있다(커버링 인덱스).

```sql
CREATE INDEX idx_visit_shop_customer_date ON visit (shop_id, customer_id, visit_date);
```

| | 적용 전 | 적용 후 |
| --- | --- | --- |
| SQL 평균 | 15.5~16.3ms | 4.2ms |
| EXPLAIN ANALYZE (5회) | 17.7~20.3ms | 5.3~5.8ms |
| 매장 요약 API 중앙값 | 48.6~56.2ms | 38.4ms |

## 넣지 않은 후보 세 개

여기까지만 보면 "인덱스 걸면 빨라진다"로 끝날 것 같지만, 실제로 더 많이 배운 건 효과가 없던 후보 쪽이었다.

| 후보 | 대상 | 결과 |
| --- | --- | --- |
| `reservation (customer_id, status, start_at)` | 재방문 관리 등의 "확정 예약 있음" 판단 | 읽은 행 그대로 55,837, 시간 그대로 |
| `campaign_message (campaign_id, control_group, send_status, customer_id)` | 성과 분석 캠페인 집계 | 읽은 행 그대로 112,784, 119~125ms → 129ms |
| `access_log (accessed_at)` | 하루 한 번 도는 접근 로그 파기 | DELETE 296ms → **374ms로 느려짐** |

- **재방문 관리**: 정렬 기준에 서브쿼리 값(동의 여부 · 최근 결제 · 예약 존재)이 들어가 있어서, `LIMIT 20`이어도 예측 3,431행을 모두 계산한 뒤에 정렬한다. 각 서브쿼리는 이미 인덱스를 타고 있었다. 느린 이유가 "찾는 방법"이 아니라 "계산해야 하는 양"이니 인덱스로는 줄지 않는다.
- **캠페인 집계**: 기간 안의 메시지를 전부 집계해야 하는 쿼리라 읽어야 하는 행 자체가 줄지 않았다.
- **접근 로그 파기**: 측정용으로 10만 행(그중 지울 대상 32,010행)을 넣고 쟀다. 지울 행을 찾는 건 빨라져도, 지울 때마다 인덱스에서도 지워야 하니 전체로는 느려졌다. 하루 한 번 새벽에 도는 작업이라 찾는 속도보다 쓰기 비용이 더 중요했다.

### 측정하다 발견한 함정: 오래된 통계

시드를 넣은 직후에는 재방문 관리 SQL이 **12.8만 행**을 읽었다. 인덱스를 바꾸지 않고 `ANALYZE TABLE`만 실행했더니 5.6만 행으로 줄었다. 대량으로 데이터를 넣은 직후에는 옵티마이저가 쓰는 테이블 통계가 실제 분포와 달라 실행 계획이 나빠질 수 있다. 측정 전에 통계를 갱신하지 않았으면 "인덱스 효과"를 잘못 읽을 뻔했다.

## 결과

- 마이그레이션 `V12`에 인덱스 **두 개만** 추가했다. 테이블 · 칼럼 변경은 없다.
- 넣지 않은 세 후보와 인덱스로 안 줄어드는 쿼리(서브쿼리 정렬, 계산식 조건)는 PR에 측정값과 함께 기록만 남겼다.
- V12 적용 뒤 측정한 주요 API는 재방문 관리 전체(121ms)와 성과 분석 3년(214ms)을 빼면 모두 중앙값 65ms 이하였다. 이 둘은 위 이유로 인덱스로 줄일 수 있는 범위 밖이다.

한계도 있다. 운영 DB가 없는 프로젝트라 실제 매장 분포가 아니라 모의 데이터 기준이고, 같은 PC에서 Docker로 띄운 MySQL로 쟀다.

## 배운 점

- "읽은 행 / 돌려준 행" 비율이 인덱스 후보를 찾는 가장 빠른 신호였다. 19,901 / 0은 설명이 필요 없었다.
- 인덱스는 읽기를 빠르게 하는 대신 쓰기마다 비용을 낸다. 실제로 재 보니 하루 한 번 도는 DELETE는 인덱스 때문에 느려졌다.
- 인덱스로 줄일 수 있는 건 "찾는 비용"이다. 계산하거나 집계해야 하는 양 자체가 많으면 쿼리 모양을 바꿔야 한다.

## 더 학습하면 좋은 개념

- **커버링 인덱스와 `Using index`** — 테이블을 읽지 않고 인덱스만으로 답하는 경우. 칼럼 순서를 정할 때 같이 고려하면 좋다.
- **Index Condition Pushdown** — 인덱스로 범위를 좁히지 못한 조건을 스토리지 엔진 단계에서 거르는 MySQL 최적화. `EXPLAIN`의 `Using index condition`을 읽을 수 있게 된다.
- **히스토그램 통계 (`ANALYZE TABLE ... UPDATE HISTOGRAM`)** — 인덱스가 없는 칼럼의 분포를 옵티마이저에 알려 준다. 위의 "오래된 통계" 문제와 이어진다.
- **Sargable 조건** — `DATE_ADD(end_date, INTERVAL n DAY) < ?`처럼 칼럼을 계산식에 넣으면 인덱스를 못 쓴다. 이번에 남겨 둔 쿼리 하나가 이 경우였다.

## 참고 자료

- [MySQL 8.4 Reference - EXPLAIN Statement (EXPLAIN ANALYZE)](https://dev.mysql.com/doc/refman/8.4/en/explain.html)
- [MySQL 8.4 Reference - Multiple-Column Indexes](https://dev.mysql.com/doc/refman/8.4/en/multiple-column-indexes.html)
- [MySQL 8.4 Reference - Statement Summary Tables](https://dev.mysql.com/doc/refman/8.4/en/performance-schema-statement-summary-tables.html)
- [MySQL 8.4 Reference - ANALYZE TABLE Statement](https://dev.mysql.com/doc/refman/8.4/en/analyze-table.html)

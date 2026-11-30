---
layout: post
title: "SQL은 쓴 순서대로 실행되지 않는다: 실행 순서로 다시 읽은 WHERE, GROUP BY, ORDER BY"
date: 2026-10-12 14:31:00 +0900
description: "MySQL 첫날 SELECT, ORDER BY, WHERE, DISTINCT, LIMIT, GROUP BY, HAVING을 하나씩 배웠다. 따로 외우면 헷갈리던 규칙들이 FROM부터 LIMIT까지의 논리적 실행 순서 하나로 설명된다는 걸 정리했다. 그 과정에서 ORDER BY '연산결과'처럼 따옴표로 쓴 별칭이 정렬을 하지 않는다는 점과, IS NULL 정렬이 값 정렬까지 해주지는 않는다는 점도 다시 확인했다."
categories: [Exploration]
tags: [mysql, sql, select, group-by, null]
mermaid: true
---

## 들어가며

MySQL 첫날은 `SELECT` 한 문장을 조금씩 키워 나가는 수업이었다. `SELECT`, `ORDER BY`, `WHERE`, `DISTINCT`, `LIMIT`, `GROUP BY`, `HAVING` 순서로 하나씩 붙였다.

수업 메모 맨 위에 이런 말이 있었다.

```sql
-- 핵심 2가지
-- 1. 어떤 열을 가져올 것인가? (정보의 종류)
-- 2. 어떤 행을 가져올 것인가? (정보의 범위)
```

문법 하나하나는 어렵지 않았다. 헷갈린 건 규칙 사이의 관계였다. "`WHERE`에서는 `count(*)`를 못 쓴다", "별칭은 `ORDER BY`에서는 되는데 `WHERE`에서는 안 된다" 같은 규칙이 따로따로 외울 거리처럼 보였다. 그런데 정리하다 보니 이 규칙들이 **실행 순서** 하나로 설명됐다.

## SQL은 적는 순서와 처리 순서가 다르다

SQL은 `SELECT`부터 적지만, 논리적으로는 `FROM`부터 처리된다.

```mermaid
flowchart LR
    A[FROM / JOIN<br/>어느 테이블?] --> B[WHERE<br/>행 거르기]
    B --> C[GROUP BY<br/>묶기]
    C --> D[HAVING<br/>그룹 거르기]
    D --> E[SELECT<br/>열 고르기·별칭]
    E --> F[DISTINCT<br/>중복 제거]
    F --> G[ORDER BY<br/>정렬]
    G --> H[LIMIT<br/>잘라내기]
```

이건 **결과가 이 순서로 처리된 것처럼 보장된다**는 논리적 순서다. 옵티마이저가 실제로 이 순서대로 실행한다는 뜻은 아니다. 그래도 "이 절에서 무엇을 볼 수 있나?"를 따질 때는 이 순서면 충분하다.

## 순서 하나로 풀리는 규칙들

### WHERE와 HAVING: 묶기 전이냐 후냐

수업 메모에는 이렇게 적혀 있었다.

> where는 데이터를 그룹화하기 전에 필터링, having은 데이터를 그룹화 하고 난 후 필터링

순서도에 대보면 당연한 이야기다. `WHERE`는 `GROUP BY`보다 먼저라서 아직 그룹이 없다. 그러니 `count(*)`처럼 그룹이 있어야 계산되는 값을 쓸 수 없다. 실습 쿼리 하나에 둘이 같이 들어 있다.

```sql
-- 수강 상태가 completed인 등록 중, 2명 이상이 등록한 과정
select course_id as '학생 등록 과정 ID', count(*) as '해당 과목 학생 수'
from enrollments
where status = 'completed'      -- ① 묶기 전에 행을 거른다
group by course_id              -- ② 과정별로 묶는다
having count(*) >= 2;           -- ③ 묶은 결과를 거른다
```

`status = 'completed'`는 행 하나만 봐도 판단할 수 있으니 `WHERE`에 둔다. `count(*) >= 2`는 묶어야 알 수 있으니 `HAVING`에 둔다. 행 조건을 `HAVING`에 써도 돌아가는 경우는 있다. 하지만 `WHERE`에 두면 묶기 전에 행 수가 줄어드니 그쪽이 자연스럽다.

### 집계 함수 옆에 일반 컬럼을 두면 생기는 에러

수업에서 일부러 에러를 낸 쿼리다.

```sql
select name, count(*) as '총 사용자 수'
from users;
```

`count(*)` 때문에 테이블 전체가 **한 그룹**으로 접힌다. 결과 행은 1개인데 `name`은 사용자 수만큼 있다. 그중 어떤 이름을 그 1개 행에 넣어야 할지 정할 수 없다.

MySQL 5.7.5부터는 `ONLY_FULL_GROUP_BY` SQL 모드가 기본으로 켜져 있다. 그래서 이 쿼리를 모호하다고 보고 거부한다. 해결 방법은 둘 중 하나다. `name`을 빼거나, `group by name`처럼 무엇을 기준으로 묶을지 정해 주면 된다.

```sql
-- status별로 묶으면 status는 그룹마다 하나로 정해진다
select status, count(*) as '사용자 수'
from users
group by status;
```

### 별칭은 SELECT에서 생기니까 WHERE에서는 아직 없다

`SELECT`에서 `as '가격'`처럼 붙인 별칭은 `SELECT` 단계에서 생긴다. 그보다 먼저 처리되는 `WHERE`에서는 쓸 수 없고, 나중인 `ORDER BY`에서는 쓸 수 있다. MySQL 공식 문서에도 표준 SQL이 `WHERE`에서 별칭 참조를 막는 이유가 나온다. `WHERE`를 평가하는 시점에는 그 컬럼 값이 아직 정해지지 않았을 수 있어서다.

### 함정: `order by '연산결과'`는 아무것도 정렬하지 않는다

이 규칙을 정리하다가 첫날 코드에서 이상한 줄을 발견했다.

```sql
select
    menu_code,
    menu_price,
    menu_code * menu_price as '연산결과'
from tbl_menu
order by '연산결과' desc;
```

의도는 "연산결과 내림차순"이었다. 그런데 `SELECT`에서는 `'연산결과'`가 별칭이 되지만, `ORDER BY`에 작은따옴표로 쓰면 **문자열 상수**가 된다. 모든 행이 똑같은 문자열 `'연산결과'`로 정렬되니 순서가 바뀌지 않는다. 에러도 나지 않아서 더 알아채기 어렵다.

MySQL에서 식별자(테이블명, 컬럼명, 별칭)를 감싸는 문자는 백틱(`` ` ``)이다. 작은따옴표는 문자열이다. `SELECT` 목록의 별칭에서만 예외적으로 작은따옴표를 받아 준다.

```sql
-- 별칭을 백틱으로 참조
order by `연산결과` desc;

-- 또는 처음부터 공백 없는 별칭을 쓰면 따옴표가 필요 없다
select menu_code * menu_price as total ...
order by total desc;
```

둘째 날 서브쿼리 실습에도 같은 패턴이 있었다(`order by '교육자 개설 과정 수' desc`). 한글 별칭을 쓰려면 따옴표가 필요해서 작은따옴표를 습관적으로 붙이게 되는데, 그게 함정이었다.

### LIMIT은 맨 마지막이다

`LIMIT`은 가장 마지막에 적용된다. 그래서 "가격 상위 5개"를 구하려면 `ORDER BY`가 반드시 있어야 한다. 정렬 없이 `LIMIT 5`를 하면 "아무 5개"가 된다.

```sql
select * from tbl_menu
order by menu_price desc
limit 1, 5;   -- offset 1, row_count 5 → 2번째부터 5개
```

`offset`은 0부터 센다. 그래서 `limit 1, 5`는 가장 비싼 메뉴를 건너뛰고 2~6위를 가져온다. 페이징으로 바꾸면 `offset = (페이지 번호 - 1) * 페이지 크기`다.

`DISTINCT`도 같은 원리다. `SELECT`로 고른 열을 기준으로 중복을 제거한다. 그래서 `select distinct category_code`는 "카테고리 코드 목록"을 돌려준다. 집계 안에서 `count(distinct author_id)`처럼 쓰면 "과정을 등록한 교육자 수"처럼 중복 없는 개수를 센다.

## NULL은 값이 아니라 "비어 있음"

둘째 날 메모에 이런 문장이 있다.

> null 값은 실제로 null이 값으로 들어있는 것이 아닌 비어있는 공간을 의미한다. 따라서 `where user_name = null` 비교식은 불가

`NULL`과 무엇을 `=`로 비교하면 결과는 참도 거짓도 아닌 `NULL`이 된다. `WHERE`는 참인 행만 남기니 아무것도 나오지 않는다. 그래서 `IS NULL`, `IS NOT NULL`을 쓴다.

정렬에서도 `NULL`은 따로 다뤄진다. MySQL은 `ASC`일 때 `NULL`을 맨 앞에, `DESC`일 때 맨 뒤에 둔다. 수업에서는 `NULL`을 뒤로 보내는 요령을 배웠다.

```sql
select * from tbl_category
order by ref_category_code is null asc;
-- is null 오름차순 시 null 값이 뒤로 빠지고 오름차순이 된다.
```

`ref_category_code is null`은 `NULL`이 아니면 `0`, `NULL`이면 `1`이다. 그래서 `NULL`이 뒤로 가는 건 맞다. 하지만 메모의 "오름차순이 된다"는 보장되지 않는다. 이 쿼리는 **NULL인지 아닌지만** 기준으로 정렬한다. `NULL`이 아닌 행끼리의 순서는 정해 주지 않는다. 값 순서까지 원하면 두 번째 정렬 키가 필요하다.

```sql
order by ref_category_code is null, ref_category_code asc;
--       ① NULL 여부로 먼저        ② 같은 그룹 안에서 값으로
```

집계 함수도 `NULL`을 따로 본다. `count(*)`는 행 수를 세지만 `count(컬럼)`은 그 컬럼이 `NULL`인 행을 빼고 센다. `sum`, `avg`도 `NULL`을 무시한다.

## 정리

| 질문 | 실행 순서로 본 답 |
|------|------------------|
| `WHERE`에서 `count(*)`를 왜 못 쓰나? | `WHERE`는 `GROUP BY`보다 먼저라 그룹이 아직 없다 |
| `select name, count(*)`는 왜 에러? | 한 그룹으로 접혔는데 `name`은 여러 개라 하나를 정할 수 없다 |
| 별칭을 `WHERE`에서 왜 못 쓰나? | 별칭은 `SELECT`에서 생기고, `WHERE`는 그보다 먼저다 |
| `LIMIT`에 왜 `ORDER BY`가 필요한가? | `LIMIT`은 마지막이라 정렬된 결과를 잘라야 의미가 있다 |

- 별칭을 다시 참조할 때는 작은따옴표가 아니라 백틱을 쓴다. `ORDER BY '별칭'`은 에러 없이 정렬을 건너뛴다.
- `NULL`은 `=`로 비교되지 않는다. `ORDER BY 컬럼 IS NULL`은 NULL 여부만 정렬하므로 값 정렬 키를 하나 더 붙인다.

## 더 학습하면 좋은 개념

- **`EXPLAIN`과 실행 계획** — 논리적 순서와 실제 실행 순서가 어떻게 다른지 확인하는 도구다. 인덱스를 배우는 단원에서 다시 쓴다.
- **`sql_mode`** — `ONLY_FULL_GROUP_BY`, `STRICT_TRANS_TABLES` 같은 모드가 같은 쿼리의 에러 여부를 바꾼다. 서버마다 설정이 다를 수 있으니 확인하는 법을 알아 두면 좋다.
- **함수적 종속성(Functional Dependency)** — PK로 묶으면 `GROUP BY`에 없는 컬럼도 `SELECT`에 쓸 수 있는 경우가 있다. `ONLY_FULL_GROUP_BY`가 실제로 무엇을 검사하는지 이해하는 열쇠다.
- **키셋 페이지네이션(Keyset Pagination)** — `LIMIT offset, n`은 offset이 커질수록 앞의 행을 다 읽고 버린다. 마지막으로 본 키 이후를 `WHERE`로 거르는 방식과 비교해 볼 만하다.
- **윈도우 함수(`ROW_NUMBER`, `RANK`)** — `GROUP BY`는 행을 접지만 윈도우 함수는 행을 유지한 채 집계한다. "부서별 1등" 같은 문제를 더 직관적으로 푼다.

## 참고 자료

- [MySQL 8.0 Reference Manual - SELECT Statement](https://dev.mysql.com/doc/refman/8.0/en/select.html)
- [MySQL 8.0 Reference Manual - Problems with Column Aliases](https://dev.mysql.com/doc/refman/8.0/en/problems-with-alias.html)
- [MySQL 8.0 Reference Manual - Schema Object Names (식별자 인용)](https://dev.mysql.com/doc/refman/8.0/en/identifiers.html)
- [MySQL 8.0 Reference Manual - MySQL Handling of GROUP BY](https://dev.mysql.com/doc/refman/8.0/en/group-by-handling.html)
- [MySQL 8.0 Reference Manual - Working with NULL Values](https://dev.mysql.com/doc/refman/8.0/en/working-with-null.html)
- [MySQL 8.0 Reference Manual - LIMIT Query Optimization](https://dev.mysql.com/doc/refman/8.0/en/limit-optimization.html)

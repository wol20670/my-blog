---
layout: post
title: "뷰는 빨라지지 않고, 인덱스는 공짜가 아니다: 가상 테이블과 목차의 비용"
date: 2026-10-13 14:29:00 +0900
description: "MySQL 둘째 날 뷰와 인덱스를 배웠다. 수업 메모에는 뷰를 쓰는 이유로 편의성, 보안성, 속도가 적혀 있었다. 그런데 MySQL 뷰는 결과를 저장하지 않는 저장된 쿼리라서 속도는 뷰가 주는 이점이 아니라는 점을 정리했다. 인덱스는 EXPLAIN으로 120행 풀 스캔이 1행으로 줄어드는 걸 확인했고, 그 대가인 DML 비용과 인덱스를 못 쓰게 되는 조건을 첫날 쿼리에서 다시 찾아봤다."
categories: [Exploration]
tags: [mysql, sql, view, index, explain]
---

## 들어가며

둘째 날 오후, DML과 트랜잭션 사이에 뷰와 인덱스를 배웠다. 둘 다 "조회를 더 낫게 만드는 장치"로 소개됐다. 뷰는 복잡한 쿼리를 테이블처럼 쓰게 해 주고, 인덱스는 검색을 빠르게 해 준다.

정리하다 보니 두 개념에 같은 질문을 던지게 됐다. **"이건 실제로 무엇을 저장하고 있나?"** 무엇을 저장하느냐가 뭐가 빨라지고 뭐가 비싸지는지를 정하기 때문이다.

## 뷰: 저장된 건 결과가 아니라 쿼리

수업 시나리오는 이랬다. LMS 데이터 분석팀이 "과정별 등록 학생 수"를 매일 확인한다. 매번 JOIN과 GROUP BY를 쓰는 대신 뷰로 만들어 둔다.

```sql
create view v_courses_stats as
select
    c.course_id,
    c.title,
    count(e.enrollment_id) as '등록 학생 수'
from courses as c
left join enrollments as e on c.course_id = e.course_id
group by c.course_id, c.title;

-- 이후에는 테이블처럼
select * from v_courses_stats where `등록 학생 수` >= 3;
```

수업 메모에는 뷰를 쓰는 이유가 세 가지 적혀 있었다.

| 메모에 적은 이유 | 다시 보니 |
|------------------|-----------|
| 편의성: 복잡한 쿼리를 간단한 테이블처럼 | 맞다 |
| 보안성: 민감한 컬럼을 숨기고 허용된 컬럼만 제공 | 맞다 (권한과 함께 쓸 때) |
| 가독성 & 속도: 필요한 컬럼만 조회하니 빨라진다 | 가독성은 맞지만 속도는 뷰 덕분이 아니다 |

### 뷰는 실행할 때마다 원본 쿼리를 다시 돈다

MySQL의 뷰는 **결과를 저장하지 않는다.** 저장되는 건 `as` 뒤의 `SELECT` 문뿐이다. 뷰를 조회하면 MySQL은 두 방식 중 하나로 처리한다.

- **MERGE**: 뷰의 쿼리를 바깥 쿼리에 합쳐서 하나의 쿼리로 실행한다.
- **TEMPTABLE**: 뷰의 쿼리를 먼저 실행해 임시 테이블을 만들고, 거기서 바깥 쿼리를 실행한다.

공식 문서에 따르면 뷰에 집계 함수, `DISTINCT`, `GROUP BY`, `HAVING`, `LIMIT`, `UNION` 등이 있으면 MERGE를 쓸 수 없다. `v_courses_stats`에는 `GROUP BY`와 `count()`가 있으니 TEMPTABLE이다. 그래서 `where 등록 학생 수 >= 3`으로 몇 개만 고르더라도 **매번 전체 과정의 집계를 먼저 계산한 뒤** 거른다.

결국 뷰를 조회하는 비용은 원본 쿼리를 직접 쓰는 비용과 같거나, 임시 테이블 때문에 조금 더 든다. "필요한 컬럼만 가져와서 빠르다"는 건 `SELECT *` 대신 컬럼을 골라 쓰는 효과다. 뷰가 아니어도 똑같이 얻을 수 있다. 결과 자체를 저장해 두는 **구체화된 뷰(materialized view)**는 MySQL에 기본 기능으로 없다. 필요하면 집계 결과를 별도 테이블에 저장하고 주기적으로 갱신하는 방식으로 흉내 낸다.

### 보안성은 권한과 함께일 때 의미가 있다

시나리오의 두 번째 요구는 이랬다. 마케팅팀에는 사용자 전체 정보 대신 이메일과 이름만 넘기고 싶다(예시 코드).

```sql
create view v_marketing_users as
select name, email from users where status <> 'deleted';

grant select on lms.v_marketing_users to 'marketing'@'%';
```

마케팅 계정에 `users` 테이블 권한은 주지 않고 **뷰에만** `SELECT` 권한을 준다. 뷰만 만들고 원본 테이블 권한을 그대로 두면 숨긴 게 아니다.

### 덤: 뷰를 수정했더니 GROUP BY에 없는 컬럼이 들어갔다

뷰 수정 실습에서는 `c.status`를 추가했다.

```sql
create or replace view v_courses_stats as
select c.course_id, c.title, c.status, count(e.enrollment_id) as '등록 학생 수'
from courses as c
left join enrollments as e on c.course_id = e.course_id
group by c.course_id, c.title;   -- status는 GROUP BY에 없다
```

첫날 배운 대로라면 `ONLY_FULL_GROUP_BY` 때문에 에러가 나야 할 것 같다. 그런데 `course_id`가 `courses`의 PK라면 MySQL은 이 쿼리를 받아 준다. 그룹이 PK로 정해지면 그 그룹의 `status`는 하나로 결정되기 때문이다. 이걸 **함수적 종속성(functional dependency)**이라고 한다. MySQL 5.7.5부터 이 관계를 인식한다. `ONLY_FULL_GROUP_BY`가 검사하는 건 "GROUP BY에 적었냐"가 아니라 "값이 하나로 정해지냐"였다.

## 인덱스: 목차를 만드는 비용

수업 메모의 비유는 책의 목차였다.

> 특정 컬럼의 값과 해당 데이터의 물리적 위치를 미리 목차 형태로 만들어서 저장을 해둔다.

인덱스가 없으면 `where name = '홍길동'`을 찾으려고 첫 행부터 마지막 행까지 다 비교한다. 이를 **풀 테이블 스캔**이라고 한다. `EXPLAIN`으로 실행 계획을 보면 차이가 숫자로 보인다.

```sql
explain select * from users where name = '홍길동';

create index idx_users_name on users(name);

explain select * from users where name = '홍길동';
```

| | 인덱스 적용 전 | 인덱스 적용 후 |
|---|---|---|
| 검사 예상 행 수 (`rows`) | 120 | 1 |
| 접근 방식 | 전체를 훑는다 | 인덱스로 바로 찾는다 |

`EXPLAIN` 결과의 `type` 컬럼이 풀 스캔이면 `ALL`이다. 인덱스로 같은 값을 찾으면 `ref`로 바뀐다. `key` 컬럼에는 실제로 쓴 인덱스 이름(`idx_users_name`)이 나온다. 이 두 칸만 먼저 봐도 인덱스를 탔는지 알 수 있다.

### 목차는 정렬되어 있어야 하니까 비싸다

MySQL(InnoDB)의 기본 인덱스는 **B-Tree**다. 값이 정렬된 상태로 유지되는 트리라서 원하는 값까지 몇 단계만에 내려갈 수 있다. 정렬을 유지해야 한다는 점이 그대로 비용이 된다.

- `INSERT`: 새 행을 넣을 때 인덱스에서도 정렬된 위치를 찾아 항목을 넣는다.
- `DELETE`: 인덱스에서도 해당 항목을 찾아 지운다.
- `UPDATE`(인덱스 컬럼 값 변경): 기존 위치에서 빼고 새 위치에 넣는다. 삭제와 삽입이 둘 다 일어난다.

인덱스를 하나 더 만들 때마다 모든 쓰기 작업에 이 일이 하나씩 붙는다. 수업 메모의 결론도 이랬다. 조회 비율이 압도적으로 높은 테이블, 그리고 잘 바뀌지 않는 컬럼에 건다. PK와 UNIQUE 컬럼에는 이미 인덱스가 자동으로 만들어진다. 그래서 `where user_id = 1`은 따로 인덱스를 안 만들어도 빠르다.

### 인덱스가 있어도 못 쓰는 쿼리: 첫날 코드에서 찾기

목차가 "정렬된 값"이라는 점을 알고 나니, 첫날과 둘째 날 쿼리 중 인덱스를 걸어도 쓰지 못할 것들이 보였다.

```sql
-- ① 앞에 %가 붙은 LIKE
select menu_name, menu_price from tbl_menu
where menu_name like '%마늘%';
```

목차는 앞글자 기준으로 정렬되어 있다. "마늘로 **시작**하는"(`'마늘%'`)은 목차에서 범위로 찾을 수 있다. 하지만 "마늘을 **포함**하는"(`'%마늘%'`)은 시작 글자를 모르니 결국 전부 봐야 한다.

```sql
-- ② 컬럼에 함수를 씌운 조건
select name, created_at from users
where year(created_at) = (select year(created_at) from users where name = '홍길동');
```

인덱스는 `created_at` 값으로 정렬되어 있지 `year(created_at)`으로 정렬되어 있지 않다. 이럴 때는 컬럼을 그대로 두고 범위로 바꾸면 인덱스를 쓸 수 있다(예시 코드).

```sql
where created_at >= '2025-01-01' and created_at < '2026-01-01'
```

`created_at`에 인덱스가 없는 지금은 차이가 없다. 하지만 나중에 인덱스를 걸었는데도 느리다면 가장 먼저 의심할 패턴이다.

## 정리

- 뷰는 **쿼리를 저장**한다. 결과를 저장하지 않으니 조회할 때마다 원본 쿼리가 다시 돈다. 이점은 편의성과 (권한과 함께 쓸 때의) 보안성이다. 속도는 아니다.
- `GROUP BY`·집계가 있는 뷰는 TEMPTABLE로 처리되어 바깥 조건과 상관없이 전체 집계부터 한다.
- 인덱스는 **정렬된 목차를 별도로 저장**한다. 그래서 조회는 빨라지고 저장 공간과 쓰기 비용은 늘어난다.
- `EXPLAIN`의 `type`(`ALL` → `ref`)과 `rows`(120 → 1)로 인덱스 효과를 확인한다.
- 앞 와일드카드 `LIKE`, 컬럼에 함수를 씌운 조건은 인덱스가 있어도 쓰지 못한다.

## 더 학습하면 좋은 개념

- **복합 인덱스와 최좌측 접두사(Leftmost Prefix)** — `(a, b)` 인덱스는 `a` 조건만 있을 때는 쓰이지만 `b` 조건만 있으면 쓰이지 않는다. 인덱스를 설계할 때 컬럼 순서를 정하는 기준이다.
- **클러스터드 인덱스와 커버링 인덱스** — InnoDB는 PK 순서로 데이터를 저장한다. 그래서 보조 인덱스로 찾으면 PK로 한 번 더 찾아간다. 필요한 컬럼이 인덱스에 다 있으면 그 단계를 건너뛸 수 있다.
- **`EXPLAIN ANALYZE`** — `EXPLAIN`은 예상치지만 `EXPLAIN ANALYZE`(8.0.18+)는 실제로 실행해서 걸린 시간과 행 수를 보여 준다.
- **함수 기반 인덱스(Functional Key Parts)** — MySQL 8.0.13부터 `create index ... on users((year(created_at)))`처럼 식에 인덱스를 걸 수 있다. 위의 ② 패턴을 쿼리 수정 없이 해결하는 다른 방법이다.

## 참고 자료

- [MySQL 8.0 Reference Manual - CREATE VIEW Statement](https://dev.mysql.com/doc/refman/8.0/en/create-view.html)
- [MySQL 8.0 Reference Manual - View Processing Algorithms](https://dev.mysql.com/doc/refman/8.0/en/view-algorithms.html)
- [MySQL 8.0 Reference Manual - Detection of Functional Dependence](https://dev.mysql.com/doc/refman/8.0/en/group-by-functional-dependence.html)
- [MySQL 8.0 Reference Manual - How MySQL Uses Indexes](https://dev.mysql.com/doc/refman/8.0/en/mysql-indexes.html)
- [MySQL 8.0 Reference Manual - EXPLAIN Output Format](https://dev.mysql.com/doc/refman/8.0/en/explain-output.html)
- [MySQL 8.0 Reference Manual - Comparison of B-Tree and Hash Indexes](https://dev.mysql.com/doc/refman/8.0/en/index-btree-hash.html)

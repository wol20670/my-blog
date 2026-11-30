---
layout: post
title: "서브쿼리 안의 e.manager_id는 누구의 e일까: JOIN과 서브쿼리를 스코프로 읽기"
date: 2026-10-13 17:39:00 +0900
description: "MySQL 둘째 날 JOIN과 서브쿼리를 배우고 사원 DB로 실습했다. LEFT/RIGHT JOIN으로 짝 없는 행을 찾는 패턴, 체인에서 LEFT를 유지해야 하는 이유, 스칼라·다중 컬럼·FROM 절 서브쿼리를 정리했다. 그러다 관리자 여부를 구하는 CASE 쿼리에서 서브쿼리 안의 e.manager_id가 바깥 쿼리의 e를 가리켜 의도와 다른 상관 서브쿼리가 된다는 점을 발견했다."
categories: [Exploration]
tags: [mysql, sql, join, subquery, null]
---

## 들어가며

MySQL 둘째 날 오전에는 JOIN과 서브쿼리를 배웠다. 오후에는 사원(`tbl_employee`), 부서(`tbl_department`), 직급(`tbl_job`), 지역(`tbl_location`), 국가(`tbl_national`) 테이블로 실습했다.

수업 메모의 첫 줄은 이랬다.

> 실제 데이터베이스는 비슷한 의미를 가진 데이터들이 각각의 테이블에 분리되어 저장이 되어 있다.

나눠 저장했으니 다시 붙이는 방법이 필요하다. 그게 JOIN이다. 붙이기 전에 "조건 자체를 쿼리로 구해야 하는" 상황도 있다. 그게 서브쿼리다. 이 글은 두 문법을 정리하다가 **"이 별칭은 어디까지 보이나?"**라는 질문에 걸린 기록이다.

## JOIN: 짝이 없는 행을 어떻게 할 것인가

세 JOIN의 차이는 **짝이 없는 행을 남기느냐**뿐이다.

| 종류 | 짝 없는 왼쪽 행 | 짝 없는 오른쪽 행 | 실습 예 |
|------|----------------|------------------|---------|
| `INNER JOIN` (`JOIN`) | 버림 | 버림 | 과정 제목 + 교육자 이름 |
| `LEFT JOIN` | 남김 (오른쪽 열은 NULL) | 버림 | 소셜 로그인 연결이 없는 사용자도 포함 |
| `RIGHT JOIN` | 버림 | 남김 (왼쪽 열은 NULL) | 사원이 없는 부서도 포함 |

```sql
-- 소셜 로그인을 연결하지 않은 사용자도 나오고, provider는 NULL
select u.name as '사용자 이름', uap.provider as '소셜 로그인 제공자'
from users as u
left join user_auth_providers as uap on u.user_id = uap.user_id;
```

### "없는 것"을 찾는 패턴: OUTER JOIN + IS NULL

실습에서 제일 쓸모 있던 건 OUTER JOIN으로 짝 없는 행을 살린 뒤, `IS NULL`로 그 행만 고르는 패턴이었다.

```sql
-- 부서가 배정되지 않은 사원
select e.emp_name, j.job_name, salary
from tbl_employee as e
left join tbl_department as d on e.dept_code = d.dept_id
inner join tbl_job as j on e.job_code = j.job_code
where d.dept_title is null;

-- 사원이 한 명도 없는 부서
select d.dept_title, l.local_name, n.national_name
from tbl_employee as e
right join tbl_department as d on e.dept_code = d.dept_id
join tbl_location as l on d.location_id = l.local_code
join tbl_national as n on l.national_code = n.national_code
where e.emp_id is null;
```

`INNER JOIN`이었다면 짝 없는 행이 처음부터 사라져서 찾을 수 없다. 반대 방향의 "없는 것"을 찾을 때 `LEFT`와 `RIGHT`를 바꿔 쓰면 된다. 두 번째 쿼리를 `from tbl_department d left join tbl_employee e`로 바꿔도 결과는 같다.

### 체인에서는 LEFT가 끊기지 않게

조인을 여러 번 이을 때 주의할 점이 있다. 실습 문제 중에 "사원·대리의 이름, 직급, 부서, 국가"를 구하는 게 있었는데, 부서가 없는 사원도 나와야 했다.

```sql
select e.emp_name, j.job_name, d.dept_title, n.national_name
from tbl_employee as e
join tbl_job as j on e.job_code = j.job_code
left join tbl_department as d on e.dept_code = d.dept_id
left join tbl_location as l on d.location_id = l.local_code
left join tbl_national as n on l.national_code = n.national_code
where j.job_name = '사원' or j.job_name = '대리'
order by e.emp_id;
```

부서가 없는 사원은 `d.location_id`가 NULL이다. 여기서 다음 조인을 `INNER JOIN tbl_location`으로 쓰면 `NULL = l.local_code`는 참이 되지 않는다. 결국 앞에서 `LEFT`로 살려 둔 사원이 그 단계에서 사라진다. **NULL이 생길 수 있는 테이블에 이어 붙이는 조인은 계속 `LEFT`여야** 한다.

## 서브쿼리: 조건 자체를 쿼리로 구하기

수업에서는 서브쿼리를 이렇게 설명했다.

> 문제의 조건이 충분하지 않을 때 2개 이상의 쿼리문을 조합해서 1개의 쿼리문으로 만드는 것

"평균보다 높은 연봉"을 구하려면 평균을 먼저 알아야 한다. 그 평균을 구하는 쿼리를 괄호 안에 넣는 것이다. 실습에서 서브쿼리를 세 가지 모양으로 썼다.

```sql
-- ① 스칼라 서브쿼리: 값 1개를 돌려준다
select emp_id, emp_name, job_code, salary
from tbl_employee
where salary > (select avg(salary) from tbl_employee);

-- ② 다중 컬럼 서브쿼리: (부서, 연봉) 쌍의 목록을 돌려준다
select e.emp_name, j.job_name, d.dept_title, e.salary
from tbl_employee as e
join tbl_department as d on e.dept_code = d.dept_id
join tbl_job as j on j.job_code = e.job_code
where (e.dept_code, e.salary) in (select dept_code, max(salary)
                                  from tbl_employee
                                  group by dept_code);

-- ③ FROM 절 서브쿼리(파생 테이블): 결과를 테이블처럼 쓴다
select u.name, aut.course_count
from users u
join (select author_id, count(*) as course_count
      from courses group by author_id) as aut
  on u.user_id = aut.author_id;
```

①을 `= (select dept_code ... where emp_name = '노옹철')`처럼 쓸 때는 조심해야 한다. 동명이인이 생겨서 서브쿼리가 2행을 돌려주면 `Subquery returns more than 1 row` 에러가 난다. 여러 행이 나올 수 있으면 `IN`을 쓴다.

②는 "부서별 최고 연봉자"를 구한다. 연봉만 비교하면 다른 부서의 최고 연봉과 우연히 같은 사람도 걸린다. 그래서 부서와 연봉을 **쌍으로** 비교한다.

③의 파생 테이블에는 별칭(`as aut`)이 필수다. 괄호 안에서 만든 `course_count`는 바깥에서 `aut.course_count`로 보인다. 여기서 별칭이 **어디까지 보이는지**가 처음 신경 쓰였다.

## 발견: 서브쿼리 안의 `e`는 바깥의 `e`였다

마지막 실습 문제는 "각 사원이 관리자인지 직원인지 구분하라"였다. 내가 쓴 답은 이랬다.

```sql
select e.emp_id, e.emp_name, d.dept_title, j.job_name,
  case when (e.emp_id in (select e.manager_id from tbl_employee))
       then '관리자' else '직원' end as `구분`
from tbl_employee as e
left join tbl_department as d on e.dept_code = d.dept_id
join tbl_job as j on j.job_code = e.job_code
order by e.emp_id;
```

의도는 "누군가의 `manager_id`에 내 `emp_id`가 있으면 관리자"였다. 그런데 정리하면서 다시 읽어 보니 서브쿼리가 이상했다.

```sql
select e.manager_id from tbl_employee
```

서브쿼리 안의 `tbl_employee`에는 별칭이 없다. 그러면 `e`는 어디서 왔을까? MySQL은 이름을 **안쪽 쿼리부터 바깥쪽으로** 찾는다. 안쪽에 `e`가 없으니 바깥 쿼리의 `e`, 즉 지금 처리 중인 사원 행을 가리킨다.

그래서 이 서브쿼리는 "전체 사원의 `manager_id` 목록"이 아니다. **바깥 행의 `manager_id`를 사원 수만큼 반복한 목록**이다. 조건을 풀면 이렇게 된다.

```text
e.emp_id in (e.manager_id, e.manager_id, e.manager_id, ...)
→ e.emp_id = e.manager_id
→ "내가 내 관리자인가?"
```

자기 자신이 자기 관리자인 사원이 없다면 모든 행이 `'직원'`으로 나온다. 에러는 없다. 결과가 그럴듯한 표로 나와서 틀렸다는 걸 알아채기도 어렵다.

이렇게 바깥 쿼리의 컬럼을 참조하는 서브쿼리를 **상관 서브쿼리(correlated subquery)**라고 부른다. 바깥 행마다 다시 평가된다. 상관 서브쿼리 자체는 정상적인 문법이다. 문제는 의도하지 않았는데 그렇게 됐다는 점이다.

### 고친 버전

의도대로라면 서브쿼리는 바깥과 상관없이 "관리자 번호 목록"을 한 번 만들어야 한다.

```sql
-- 1) 접두사를 빼면 서브쿼리 안의 tbl_employee 컬럼을 가리킨다
case when e.emp_id in (select manager_id from tbl_employee)
     then '관리자' else '직원' end

-- 2) 더 안전하게: 안쪽에도 별칭을 따로 붙인다
case when e.emp_id in (select m.manager_id from tbl_employee m)
     then '관리자' else '직원' end

-- 3) 상관 서브쿼리를 의도해서 쓰는 버전: "나를 관리자로 둔 사원이 있는가?"
case when exists (select 1 from tbl_employee m where m.manager_id = e.emp_id)
     then '관리자' else '직원' end
```

같은 테이블을 바깥과 안에서 동시에 쓸 때는 **양쪽에 다른 별칭**을 붙이는 게 가장 확실하다. 3번처럼 일부러 바깥을 참조할 때도 `e`와 `m`이 구분되니 읽을 때 헷갈리지 않는다.

### 덤: `IN`은 괜찮지만 `NOT IN`은 NULL을 조심

`manager_id`에는 NULL이 있다(관리자가 없는 사원). `IN`에서는 NULL이 섞여도 일치하는 값만 찾으면 되니 문제가 없다. 그런데 "관리자가 아닌 사원"을 `NOT IN`으로 구하면 결과가 0행이 된다.

```sql
where e.emp_id not in (select manager_id from tbl_employee)
-- 목록에 NULL이 하나라도 있으면 "emp_id <> NULL"이 NULL → 어떤 행도 참이 안 됨
```

이럴 때는 `NOT EXISTS`를 쓰거나 서브쿼리에 `where manager_id is not null`을 붙인다. 첫날 정리한 "NULL은 비교되지 않는다"가 여기서 다시 나온다.

## 정리

- JOIN 종류의 차이는 짝 없는 행을 남기느냐다. OUTER JOIN + `IS NULL`로 "없는 것"을 찾는다.
- NULL이 생길 수 있는 테이블 뒤에 이어 붙이는 조인은 계속 `LEFT`로 둔다.
- 서브쿼리는 스칼라(1값), 다중 행/컬럼(`IN`), 파생 테이블(별칭 필수)로 쓴다.
- 서브쿼리 안의 이름은 안쪽부터 찾고, 없으면 바깥에서 찾는다. 같은 테이블을 안팎에서 쓰면 별칭을 다르게 붙인다. 안 그러면 의도치 않은 상관 서브쿼리가 된다.

## 더 학습하면 좋은 개념

- **셀프 조인(Self Join)** — 수업 메모에 제목만 있고 비어 있던 항목이다. `tbl_employee e join tbl_employee m on e.manager_id = m.emp_id`로 "사원과 그 관리자 이름"을 한 줄에 놓는 방식이라, 이번 관리자 문제와 바로 이어진다.
- **`EXISTS`와 세미 조인** — `IN`과 `EXISTS`가 각각 언제 유리한지, MySQL 옵티마이저가 서브쿼리를 조인으로 바꾸는 과정을 알면 쿼리 선택 기준이 생긴다.
- **윈도우 함수로 그룹별 최댓값 구하기** — "부서별 최고 연봉자"는 `RANK() OVER (PARTITION BY dept_code ORDER BY salary DESC)`로도 풀 수 있다. 동점자 처리를 더 명확하게 제어할 수 있다.
- **JOIN의 `ON`과 `WHERE`의 차이** — `LEFT JOIN`에서 오른쪽 테이블 조건을 `ON`에 두느냐 `WHERE`에 두느냐에 따라 결과가 달라진다. "없는 것 찾기" 패턴을 응용할 때 꼭 필요하다.

## 참고 자료

- [MySQL 8.0 Reference Manual - JOIN Clause](https://dev.mysql.com/doc/refman/8.0/en/join.html)
- [MySQL 8.0 Reference Manual - Correlated Subqueries](https://dev.mysql.com/doc/refman/8.0/en/correlated-subqueries.html)
- [MySQL 8.0 Reference Manual - Row Subqueries](https://dev.mysql.com/doc/refman/8.0/en/row-subqueries.html)
- [MySQL 8.0 Reference Manual - Derived Tables](https://dev.mysql.com/doc/refman/8.0/en/derived-tables.html)
- [MySQL 8.0 Reference Manual - Subquery Errors](https://dev.mysql.com/doc/refman/8.0/en/subquery-errors.html)

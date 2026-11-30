---
layout: post
title: "where id = 99는 실패가 아니었다: 제약 조건이 막는 것과 트랜잭션이 막지 못하는 것"
date: 2026-10-13 14:54:00 +0900
description: "DDL로 제약 조건을 만들고, DML로 일부러 위반해 보고, 계좌이체 예제로 트랜잭션을 배웠다. FK가 고아 데이터를 막는 방식, DROP·TRUNCATE·DELETE의 차이를 정리했다. 그러다 롤백 실습에서 존재하지 않는 계좌로 UPDATE를 해도 에러가 나지 않는다는 점에 주목했다. 실패를 판단하는 건 DB가 아니라 실행하는 쪽이고, 규칙을 DB로 옮기면 그 실패가 에러가 된다는 점을 정리했다."
categories: [Exploration]
tags: [mysql, sql, constraint, foreign-key, transaction]
mermaid: true
---

## 들어가며

둘째 날 오후는 데이터를 꺼내는 쪽에서 **만들고 바꾸는 쪽**으로 넘어갔다. 테이블을 정의하는 DDL, 데이터를 바꾸는 DML, 여러 변경을 하나로 묶는 트랜잭션 순서였다.

DDL 수업 메모의 첫 문단이 인상적이었다.

> 테이블을 만드는 것은 단순히 칸을 나누는 작업이 아니다. 데이터가 지켜야 할 규칙을 정의하고, 데이터베이스가 스스로 데이터의 품질을 유지하도록 만드는 시스템을 설계하는 과정이다.

메모에서는 제약 조건을 "자동 경찰"이라고 불렀다. 이 글은 그 경찰이 무엇을 막아 주는지, 그리고 **무엇은 못 막는지** 정리한 기록이다.

## 제약 조건: DB가 거절하는 것들

```sql
create table tb1(
    user_id     int primary key,
    user_pwd    varchar(12) not null comment '사용자 비밀번호',
    email       varchar(30) not null unique comment '이메일',
    user_status varchar(10) default 'active' comment '계정 활성 상태',
    created_at  timestamp not null default current_timestamp comment '가입 일시'
) comment '서비스 유저 정보 테이블';

create table tb2(
    user_id   int primary key,
    author_id int not null comment 'tb1에서 전달 받는 외래키',
    -- ...
    foreign key(`author_id`) references `tb1`(`user_id`)
);
```

| 제약 조건 | 지키는 규칙 | 위반하면 |
|-----------|-------------|----------|
| `NOT NULL` | 반드시 값이 있어야 한다 | INSERT 거부 |
| `UNIQUE` | 테이블 안에서 중복 불가 | 중복 키 에러 |
| `PRIMARY KEY` | NOT NULL + UNIQUE, 행의 대표 식별자 | 중복/NULL 거부 |
| `FOREIGN KEY` | 부모 테이블에 있는 값만 허용 | 자식 INSERT 거부, 부모 DELETE 거부 |
| `DEFAULT` | 값을 안 주면 기본값 | (위반 개념 없음) |

DML 실습은 이 규칙을 일부러 어겨 보는 시간이었다. 가장 기억에 남은 건 외래 키다.

```sql
-- users에 없는 999번 회원을 교육자로 넣으려 하면 → 거부
insert into courses (`author_id`, `title`, `description`)
values (999, 'SQL 제약조건!', '제약조건을 확인해봐요');

-- courses가 참조 중인 1번 사용자를 지우려 하면 → 거부
delete from users where user_id = 1;
```

방향만 다를 뿐 같은 규칙이다. **자식이 가리키는 부모는 반드시 존재해야 한다.** 없는 부모를 가리키는 자식을 만들 수도 없고, 자식이 남아 있는 부모를 지울 수도 없다. 메모에서는 이걸 "고아 데이터를 방지한다"고 적었다. 부모를 지울 때 자식을 어떻게 할지는 `ON DELETE` 옵션(`RESTRICT`, `CASCADE`, `SET NULL`)으로 정한다. 아무것도 안 쓰면 거부(`RESTRICT`)가 기본이다.

반대로 **타입은 생각보다 관대했다.** `name` 컬럼(문자열)에 숫자 `123`을 넣었더니 에러 없이 문자열 `'123'`으로 들어갔다. 숫자를 문자열로 바꾸는 건 정보 손실이 없어서 MySQL이 암묵적으로 변환해 준다. 타입만 믿고 "이상한 값은 DB가 막아 주겠지" 하면 안 된다는 뜻이다.

## 지우는 세 가지 방법

| 명령 | 지우는 것 | 구조 | `ROLLBACK` |
|------|-----------|------|------------|
| `DELETE FROM t WHERE ...` | 조건에 맞는 행 | 유지 | 가능 (DML) |
| `TRUNCATE TABLE t` | 모든 행 | 유지 | 불가 |
| `DROP TABLE t` | 행 + 테이블 자체 | 삭제 | 불가 |

`TRUNCATE`와 `DROP`이 롤백되지 않는 이유는 DDL이기 때문이다. MySQL에서 DDL을 실행하면 **암묵적 커밋(implicit commit)**이 일어난다. 그 전까지 진행 중이던 트랜잭션도 함께 확정된다. 그래서 트랜잭션 안에서 `TRUNCATE`를 섞어 쓰면 앞의 작업까지 되돌릴 수 없게 된다.

`UPDATE`와 `DELETE`에서 메모에 강조된 건 `WHERE`였다.

> where 조건절에는 1개의 행을 식별할 수 있는 유일한 값으로 조건을 거는 것이 권장된다.

`where user_id = 1`처럼 PK나 UNIQUE 컬럼으로 거는 이유다. `WHERE`를 빠뜨리면 테이블 전체가 바뀐다.

## 트랜잭션: 계좌이체를 하나로 묶기

마지막 실습은 계좌이체였다.

```sql
create table accounts(
    id      int primary key,
    owner   varchar(50),
    balance decimal(10,2)
);
insert into accounts(id, owner, balance)
values (1, '홍길동', 10000.00), (2, '김짱구', 5000.00);
```

이체는 논리적으로 하나의 작업이지만 실제로는 `UPDATE` 두 번이다. 첫 번째만 성공하고 두 번째 전에 문제가 생기면 3000원이 사라진다. 그래서 둘을 하나의 단위로 묶는다.

```mermaid
sequenceDiagram
    participant U as 실행하는 쪽
    participant DB as MySQL
    U->>DB: START TRANSACTION
    U->>DB: UPDATE id=1 balance - 3000
    U->>DB: UPDATE id=2 balance + 3000
    Note over U,DB: 아직 확정 전 (같은 세션에서는 바뀐 값이 보임)
    alt 모두 정상
        U->>DB: COMMIT
    else 하나라도 문제
        U->>DB: ROLLBACK
    end
```

MySQL은 기본이 `autocommit` 모드라서 문장 하나하나가 바로 확정된다. `START TRANSACTION`을 하면 `COMMIT`이나 `ROLLBACK`을 만날 때까지 그 자동 확정이 멈춘다.

## 발견: `where id = 99`는 에러가 아니다

실패 시나리오 실습은 이랬다.

```sql
start transaction;
update accounts set balance = balance - 3000 where id = 1;
update accounts set balance = balance + 3000 where id = 99;  -- 없는 계좌
select * from accounts;
-- 작업 중 일부가 문제 발생 했기 때문에 돌이킨다.
rollback;
```

`rollback`을 하면 홍길동의 잔액은 원래대로 돌아온다. 그런데 다시 보니 두 번째 `UPDATE`에서 **에러가 나지 않았다.** 99번 계좌가 없으니 조건에 맞는 행이 0개일 뿐이다. MySQL 입장에서는 "0개 행을 수정하라"는 요청을 정상적으로 처리한 것이다.

```text
Query OK, 0 rows affected
Rows matched: 0  Changed: 0  Warnings: 0
```

그러니까 저 `rollback`은 DB가 실패를 감지해서 실행된 게 아니다. **내가 결과를 보고 "이상하다"고 판단해서** 직접 친 것이다. 트랜잭션은 "되돌릴 수 있는 상태"를 만들어 줄 뿐이고, 되돌릴지는 실행하는 쪽이 정한다.

Workbench에서 손으로 실행할 때는 내가 판단하면 된다. 하지만 애플리케이션에서 이 쿼리를 돌리면 아무도 `0 rows affected`를 보지 않는다. 확인하지 않으면 출금만 되고 입금은 안 된 채로 `COMMIT`될 수 있다.

### 실패를 실패로 만드는 두 가지 방법

**① 영향받은 행 수를 확인한다.** JDBC의 `executeUpdate()`는 영향받은 행 수를 `int`로 돌려준다. 이체처럼 정확히 1행이 바뀌어야 하는 작업이면 그 값을 확인하고, 아니면 예외를 던져 롤백한다(예시 코드).

```java
int updated = pstmt.executeUpdate();   // "update ... where id = ?"
if (updated != 1) {
    throw new IllegalStateException("입금 계좌를 찾을 수 없습니다: " + toId);
}
```

**② 규칙을 DB로 옮긴다.** 앞에서 본 제약 조건이 바로 이 방법이다. 예를 들어 잔액이 음수가 되면 안 된다는 규칙은 지금 어디에도 없다. 홍길동에게서 20000원을 빼도 `-10000.00`이 정상적으로 저장된다. MySQL 8.0.16부터는 `CHECK` 제약 조건이 실제로 검사된다(예시 코드).

```sql
alter table accounts
add constraint chk_balance_non_negative check (balance >= 0);
```

이제 잔액보다 큰 출금은 "0행 수정"이 아니라 **에러**가 된다. 에러가 나면 애플리케이션이 예외로 받아 롤백할 수 있다. 제약 조건 수업에서 말한 "DB가 스스로 품질을 지키게 한다"는 말은 결국 **조용히 지나갈 실패를 시끄러운 에러로 바꾼다**는 뜻이었다.

## 정리

- 제약 조건은 DB가 거절할 수 있는 규칙이다. FK는 "자식이 가리키는 부모는 존재해야 한다"를 INSERT와 DELETE 양쪽에서 지킨다.
- 타입은 생각보다 관대하다. 숫자는 문자열 컬럼에 조용히 변환되어 들어간다.
- `DELETE`는 롤백되지만 `TRUNCATE`와 `DROP`은 DDL이라 암묵적 커밋이 일어나 롤백할 수 없다.
- 조건에 맞는 행이 없는 `UPDATE`는 에러가 아니라 "0행 처리"다. 트랜잭션은 되돌릴 수 있게 해 줄 뿐, 실패를 판단하는 건 실행하는 쪽이다.
- 판단을 확실하게 하려면 영향받은 행 수를 확인하거나, `CHECK`·`FK` 같은 제약 조건으로 규칙을 DB에 옮겨 에러로 만든다.

## 더 학습하면 좋은 개념

- **트랜잭션 격리 수준(Isolation Level)** — 두 사람이 같은 계좌를 동시에 이체하면 어떻게 될까? InnoDB 기본값인 `REPEATABLE READ`와 다른 격리 수준의 차이를 알아야 동시성 문제를 다룰 수 있다.
- **`SELECT ... FOR UPDATE`** — 잔액을 읽고 계산해서 쓰는 사이에 다른 트랜잭션이 끼어들지 못하게 행에 잠금을 거는 방법이다.
- **`ON DELETE CASCADE` / `SET NULL`** — 부모 삭제를 거부하는 대신 자식을 함께 지우거나 연결만 끊는 옵션이다. 편하지만 의도치 않게 대량 삭제가 일어날 수 있어 선택 기준이 필요하다.
- **Spring `@Transactional`** — JDBC로 직접 `commit`/`rollback`을 쓰던 것을 선언으로 바꾼다. 기본적으로 RuntimeException에서만 롤백한다는 규칙이 위의 "행 수 확인 후 예외" 패턴과 이어진다.

## 참고 자료

- [MySQL 8.0 Reference Manual - FOREIGN KEY Constraints](https://dev.mysql.com/doc/refman/8.0/en/create-table-foreign-keys.html)
- [MySQL 8.0 Reference Manual - CHECK Constraints](https://dev.mysql.com/doc/refman/8.0/en/create-table-check-constraints.html)
- [MySQL 8.0 Reference Manual - START TRANSACTION, COMMIT, and ROLLBACK](https://dev.mysql.com/doc/refman/8.0/en/commit.html)
- [MySQL 8.0 Reference Manual - Statements That Cause an Implicit Commit](https://dev.mysql.com/doc/refman/8.0/en/implicit-commit.html)
- [MySQL 8.0 Reference Manual - TRUNCATE TABLE Statement](https://dev.mysql.com/doc/refman/8.0/en/truncate-table.html)
- [MySQL 8.0 Reference Manual - Type Conversion in Expression Evaluation](https://dev.mysql.com/doc/refman/8.0/en/type-conversion.html)

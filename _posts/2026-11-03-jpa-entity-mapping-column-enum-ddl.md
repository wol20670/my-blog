---
layout: post
title: "@Column은 테이블을 만들 때의 이야기였다: 무시된 DEFAULT와 관리자를 일반 회원으로 바꾼 ORDINAL"
date: 2026-11-03 11:29:00 +0900
description: "JPA 엔티티 매핑 수업에서 @Column의 nullable, unique, length, columnDefinition과 @Enumerated를 배웠다. ddl-auto: create로 Hibernate가 만든 DDL을 확인하고, 각 옵션이 실행 중에도 데이터를 막아 주는지 실험했다. columnDefinition의 default 'Y'는 JPA로 저장하면 적용되지 않아 NULL이 들어갔다. 수업 주석이 숙제로 남긴 ORDINAL 실험에서는 enum 순서만 바꿨는데 관리자로 저장한 회원이 에러 없이 일반 회원으로 읽혔다."
categories: [Exploration]
tags: [java, jpa, entity, hibernate, enum]
---

## 들어가며

[이전 글]({{ site.baseurl }}/posts/jpa-dto-entity-repository-flow/)에서는 같은 회원 등록 예제로 **DTO가 Entity가 되어 DB까지 가는 흐름**을 따라갔다. 이번 글은 그 흐름의 끝에 있는 `Member` 엔티티 자체를 본다. 클래스 위아래에 붙은 매핑 어노테이션들이다.

```java
@Entity
@Table(name = "tbl_member")
public class Member {

    @Id
    @Column(name = "member_no")
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private int memberNo;

    @Column(name = "member_id", nullable = false, unique = true, columnDefinition = "varchar(10)")
    private String memberId;

    @Column(name = "member_pwd", nullable = false)
    private String memberPwd;

    @Column(name = "phone", unique = true)
    private String phone;

    @Column(name = "address", length = 900)
    private String address;

    @Column(name = "enroll_date")
    private LocalDateTime enrollDate;

    @Column(name = "member_role")
    @Enumerated(EnumType.STRING)
    private MemberRole memberRole;

    @Column(name = "status", columnDefinition = "char(1) default 'Y'")
    private String status;
}
```

수업 주석에서 눈에 걸린 문장이 둘 있었다.

> ※ 위 속성들은 JPA가 테이블을 생성(DDL)할 때 사용된다.

> ※ ORDINAL로 바꿔서 실행해보고 DDL과 DB에 저장되는 값을 비교해보자.

첫 번째 문장은 "그럼 실행 중에는?"이라는 질문을 남겼다. 두 번째는 숙제로 남아 있었다. 둘 다 실행해서 확인했다.

> 실습은 MySQL을 쓰는데, 정리할 때는 로컬 MySQL을 켤 수 없었다. 그래서 복사본에서 H2를 MySQL 모드로 띄우고, Hibernate에는 **MySQL 방언(`MySQLDialect`)을 그대로** 지정했다. 아래 DDL은 MySQL에 보낼 것과 같은 문장이다. 다만 DB가 거절할 때의 에러 메시지는 H2의 것이라서, MySQL에서는 문구가 다르다.

## Hibernate가 만든 DDL

`application.yaml`은 `ddl-auto: create`였다. 실행할 때마다 테이블을 지우고 엔티티를 보고 새로 만든다. 콘솔에 찍힌 DDL은 이랬다.

```sql
create table tbl_member (
    member_no integer not null auto_increment,
    enroll_date datetime(6),
    address varchar(900),
    member_id varchar(10) not null,
    member_name varchar(255),
    member_pwd varchar(255) not null,
    phone varchar(255),
    status char(1) default 'Y',
    member_role enum ('ROLE_ADMIN','ROLE_MEMBER'),
    primary key (member_no)
) engine=InnoDB

alter table tbl_member add constraint UK35ypgkanb6sdhg3w2vm7a3hth unique (member_id)
alter table tbl_member add constraint UKpjk14ciouogycw4l00u28rjuo unique (phone)
```

어노테이션과 DDL을 나란히 놓으면 이렇다.

| 어노테이션 | DDL |
|------------|-----|
| `columnDefinition = "varchar(10)"` | `member_id varchar(10)` — 적은 문자열이 **그대로** 들어간다 |
| `nullable = false` | `not null` |
| `unique = true` | 별도 `alter table ... unique` (이름은 Hibernate가 자동 생성) |
| `length = 900` | `varchar(900)` |
| 아무 옵션 없는 `String` | `varchar(255)` (기본 길이) |
| `LocalDateTime` | `datetime(6)` (마이크로초까지) |
| `@Enumerated(EnumType.STRING)` | MySQL `enum('ROLE_ADMIN','ROLE_MEMBER')` |
| `columnDefinition = "char(1) default 'Y'"` | `status char(1) default 'Y'` |

`columnDefinition`은 Hibernate가 해석하지 않고 **SQL 조각을 그대로 붙인다.** 그래서 `length`나 `nullable`보다 우선하고, DB마다 문법이 다르면 그 DB에서만 동작한다. `STRING` enum이 `varchar`가 아니라 MySQL 전용 `enum(...)` 타입이 된 것도 주석에 적힌 그대로였다. 주석에는 "Hibernate 6 + MySQL"이라고 적혀 있었는데, 이 프로젝트(Spring Boot 4.1.2)가 실제로 쓰는 Hibernate 7.4에서도 같았다.

## 실행 중에는 누가 막아 줄까

DDL에 제약 조건이 생겼으니, 이제 규칙을 어기는 값을 JPA로 저장해 봤다.

| 시도 | 결과 | 막은 주체 |
|------|------|-----------|
| `memberId = null` | `PropertyValueException: not-null property references a null or transient value ... Member.memberId` | **Hibernate** (SQL 전송 전) |
| `memberId = "abcdefghijk"` (11자) | `Value too long for column "MEMBER_ID CHARACTER VARYING(10)"` | DB |
| 이미 있는 `phone` | `Unique index or primary key violation ... (PHONE)` | DB |

세 경우 모두 Spring이 `DataIntegrityViolationException`으로 감싸서 던졌다. 그런데 **막힌 위치**가 달랐다.

`nullable = false`는 DB까지 가지 않았다. 이 실행에서 Hibernate가 보낸 INSERT를 세어 보니 4건이었다. 성공 2건, 길이 초과 1건, 중복 1건이다. null 케이스는 INSERT 자체가 나가지 않았다. Hibernate는 Bean Validation이 클래스패스에 없으면 `nullable = false` 필드를 **저장 직전에 직접 검사**한다. 그래서 주석의 "DDL을 만들 때 사용된다"는 절반만 맞았다. `nullable`은 실행 중에도 Hibernate가 한 번 쓴다.

반면 길이와 `unique`는 Hibernate가 검사하지 않는다. DB가 거절해야 비로소 에러가 난다. 그래서 `ddl-auto: none`으로 **이미 있는 테이블**에 붙였는데 그 테이블에 제약이 없다면, `unique = true`, `length = 10`은 아무것도 막지 못한다. 어노테이션은 "이렇게 만들어 달라"는 설계도일 뿐이고, 실제로 막는 건 그 설계도대로 **만들어진 테이블**이다.

## `default 'Y'`는 적용되지 않았다

DDL에는 분명히 `status char(1) default 'Y'`가 있다. 그런데 `status`를 넣지 않고 회원을 저장하면?

```java
// status 자리에 null
svc.registMember(new MemberRegistDTO("user02", "pw", "lee", "010-2", "busan",
        LocalDateTime.now(), MemberRole.ROLE_MEMBER, null));
```

| 저장 방법 | 저장된 `status` |
|-----------|-----------------|
| JPA로 `status = null` 저장 | **`NULL`** |
| SQL로 `status` 컬럼을 빼고 INSERT | `Y` |

JPA가 보낸 INSERT를 보면 이유가 바로 보인다.

```sql
insert into tbl_member (address, enroll_date, member_id, member_name, member_pwd, member_role, phone, status)
values (?, ?, ?, ?, ?, ?, ?, ?)
```

Hibernate는 기본적으로 **모든 컬럼을 넣는 INSERT**를 만든다. `status` 자리에 `null`을 명시적으로 넣는다. DB의 `DEFAULT`는 "컬럼을 **생략했을 때**" 쓰는 값이지 "null이 들어왔을 때" 쓰는 값이 아니다. 그래서 `NULL`이 그대로 저장된다.

실습 코드에서는 이 문제가 드러나지 않았다. 콘솔 입력을 받는 `Section01Application`이 항상 `newMember.setStatus("Y")`를 해 주고 있었기 때문이다. DB 기본값에 기대는 것 같지만, 실제로 `'Y'`를 넣고 있던 건 자바 코드였다.

기본값을 확실히 하고 싶다면 자바 쪽에서 정하는 게 낫다.

```java
@Column(name = "status", columnDefinition = "char(1) default 'Y'")
private String status = "Y";   // 필드 초기값 (예시 코드)
```

Hibernate의 `@DynamicInsert`로 null인 컬럼을 INSERT에서 빼는 방법도 있다. 다만 엔티티마다 SQL이 달라지니 이유가 분명할 때만 쓴다.

## 숙제: ORDINAL로 바꿔 보기

주석이 남긴 숙제를 했다. `@Enumerated(EnumType.ORDINAL)`로 바꾸고 관리자 회원을 하나 저장했다.

```sql
member_role tinyint
```

```text
ORDINAL wrote ROLE_ADMIN -> raw member_role = 1
```

컬럼은 `tinyint`가 됐고, `ROLE_ADMIN`은 `1`로 저장됐다. enum이 `ROLE_MEMBER, ROLE_ADMIN` 순서라서 `ROLE_ADMIN`이 두 번째, 즉 인덱스 1이다.

여기까지는 주석의 장점 설명대로 "숫자라서 작다"다. 문제는 그다음이다. 누군가 enum을 알파벳 순으로 정리했다고 해 보자.

```java
public enum MemberRole {
    // ROLE_MEMBER, ROLE_ADMIN;   // 저장할 때
    ROLE_ADMIN, ROLE_MEMBER;      // 순서만 바꿈
}
```

테이블은 그대로 두고(`ddl-auto: none`) 같은 회원을 다시 읽었다.

```text
enum order now = [ROLE_ADMIN, ROLE_MEMBER]
raw member_role = 1 -> read as ROLE_MEMBER
```

DB에는 여전히 `1`이 있다. 하지만 이제 `1`번은 `ROLE_MEMBER`다. **관리자로 가입한 회원이 일반 회원으로 읽혔다.** 반대로 일반 회원들은 전부 `0` → `ROLE_ADMIN`, 관리자가 된다. 에러도, 경고도 없다.

주석의 단점 설명은 "필드 추가, 순서 변경 시 데이터 혼돈"이었다. 실제로 보니 "혼돈"보다 훨씬 구체적이다. 권한 같은 enum이라면 **권한이 조용히 뒤바뀌는 보안 사고**다. 중간에 새 값을 끼워 넣는 것만으로도 그 뒤의 값이 전부 밀린다.

`STRING`이면 DB에 `'ROLE_ADMIN'`이라는 이름이 저장된다. 순서를 바꿔도 이름으로 찾으니 영향이 없다. 이름을 바꾸면 매칭에 실패해서 **에러가 난다.** 조용히 틀리는 것보다 시끄럽게 실패하는 쪽이 안전하다. [MySQL 제약 조건 글]({{ site.baseurl }}/posts/sql-constraints-transaction-rollback/)에서 정리한 "조용한 실패를 에러로 바꾼다"와 같은 이유로 `STRING`을 쓴다.

## `ddl-auto: create`에 대해

이번 실습의 설정은 `ddl-auto: create`였다. 매번 시작할 때 테이블을 `drop`하고 다시 만든다. 그래서 앱을 재시작할 때마다 이전에 등록한 회원이 사라진다. 매핑을 바꿔 가며 DDL을 확인하는 지금 같은 학습에는 편하다. 하지만 실습 DB(`menudb`)를 다른 예제와 같이 쓰고 있으니, 이름이 겹치는 테이블이 있으면 그 데이터도 같이 지워진다.

나중의 Security 실습은 `ddl-auto: none`으로 두고 `resources/sql`의 스크립트로 테이블을 직접 만들었다. 그 경우 위에서 본 것처럼, 엔티티의 `unique`/`length`가 아니라 **스크립트의 제약 조건**이 실제로 데이터를 지킨다.

## 정리

- `@Column`의 `nullable`, `unique`, `length`, `columnDefinition`은 Hibernate가 DDL을 만들 때 쓰는 정보다. `columnDefinition`은 SQL 조각이 그대로 붙는다.
- 실행 중에는 `nullable = false`만 Hibernate가 저장 전에 직접 검사한다(Bean Validation이 없을 때). 길이와 `unique`는 테이블의 제약 조건이 있어야 DB가 막는다.
- JPA는 모든 컬럼을 넣는 INSERT를 보낸다. 그래서 필드가 `null`이면 DB의 `DEFAULT`가 적용되지 않는다. 기본값은 자바 필드 초기값으로 정한다.
- `ORDINAL`은 enum의 순서 번호를 저장한다. 순서를 바꾸면 기존 데이터의 의미가 에러 없이 바뀐다. 실제로 관리자가 일반 회원으로 읽혔다.
- enum은 `STRING`으로 저장한다. 순서 변경에 안전하고, 이름이 바뀌면 에러로 드러난다.

## 더 학습하면 좋은 개념

- **`AttributeConverter`** — enum을 `'A'`, `'M'` 같은 코드 값으로 저장하고 싶을 때 쓴다. `ORDINAL`의 공간 효율과 `STRING`의 안전성을 함께 얻는 방법이다.
- **Bean Validation(`@NotNull`, `@Size`)과 `ddl-auto`** — 엔티티에 `@NotNull`, `@Size(max = 10)`을 달면 Hibernate가 저장 전에 검증하고, DDL 생성에도 반영한다. `@Column`과 어떤 점이 다른지 비교해 볼 만하다.
- **스키마 마이그레이션 도구(Flyway, Liquibase)** — 실무에서는 `ddl-auto`로 운영 DB를 바꾸지 않는다. 버전이 붙은 SQL 스크립트로 스키마 변경 이력을 관리한다.
- **`@DynamicInsert` / `@DynamicUpdate`** — null이거나 바뀌지 않은 컬럼을 SQL에서 빼는 Hibernate 기능이다. DB 기본값 문제와 함께, 언제 쓰고 언제 피하는지 알아 두면 좋다.

## 참고 자료

- [Jakarta Persistence 3.1 Specification - Column / Enumerated](https://jakarta.ee/specifications/persistence/3.1/jakarta-persistence-spec-3.1.html)
- [Hibernate ORM Documentation (User Guide - Basic values / Schema generation)](https://hibernate.org/orm/documentation/)
- [Spring Boot Reference - Database Initialization (ddl-auto)](https://docs.spring.io/spring-boot/how-to/data-initialization.html)
- [MySQL 8.0 Reference Manual - Data Type Default Values](https://dev.mysql.com/doc/refman/8.0/en/data-type-defaults.html)

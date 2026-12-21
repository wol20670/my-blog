---
layout: post
title: "캐시는 붙이는 것보다 지우는 시점이 어렵다: 요구사항에서 Redis까지"
date: 2026-12-21 09:00:00 +0900
description: "강좌 목록 조회에 @Cacheable을 붙여 캐시 적중과 미스를 직접 확인했다. 그다음 질문은 '어디에 붙일까'보다 '언제 갱신하고 언제 지울까', '서버가 여러 대면 어떻게 될까'였다. 캐시를 쓰는 이유, 로컬 캐시와 분산 캐시의 선택 기준, Hit/Miss와 갱신/파기, TTL, Redis 분산 캐시의 장단점을 정리했다."
categories: [Exploration]
tags: [java, spring, cache, caffeine, redis]
mermaid: true
---

## 들어가며

[지난 글]({% post_url 2026-12-18-spring-async-retryable-scheduled %})에서는 느린 외부 호출을 사용자가 기다리지 않게 만들었다. 이번 수업은 반대 방향의 질문이었다. **같은 결과를 매번 다시 계산하지 않으려면?**

실습 도메인은 LMS(강의 관리 시스템)이고, 이벤트 스토밍 보드의 Read Model "수강 가능 강좌 목록"에 캐시를 붙였다. 오늘 정리할 것은 네 가지다.

| # | 주제 | 보는 관점 |
|---|------|-----------|
| 1 | 캐시를 왜 써야 하는가 | 요구사항 및 설계 |
| 2 | 로컬 캐시와 분산 캐시 | 서버 구성에 따라 무엇을 고를지 |
| 3 | 캐시 Hit/Miss, 갱신/파기, TTL | 동작 원리, 갱신/파기 시점, TTL 설정 기준 |
| 4 | Redis 분산 캐시 | 장점과 단점 |

실습 코드는 Spring Boot + Spring Data JPA + MySQL에 로컬 캐시로 Caffeine을 썼다. 무거운 쿼리를 흉내 내려고 조회 메서드 안에서 `Thread.sleep(1000)`으로 1초를 기다리게 해 두었다. 그래서 콘솔에 `[DB 조회]` 로그와 SQL이 찍히면 캐시 미스이고, 찍히지 않으면 캐시 적중이다.

## 1. 캐시를 왜 써야 하는가: 요구사항에서 출발한다

처음엔 "느린 곳에 캐시를 붙이면 빨라진다" 정도로만 생각했다. 수업에서 강조한 건 순서가 반대라는 점이었다. **캐시는 아무 데나 붙이는 게 아니라, 요구사항을 보고 적용 대상 후보를 고르는 것**이다.

LMS에서 수강생은 신청할 강좌를 고르려고 강좌 목록을 계속 본다. 반면 강좌 정보는 강사가 가끔 수정한다. 이 성격을 표로 정리하면 캐시 후보가 보인다.

| 기준 | 수강 가능 강좌 목록 | 수강 신청(결제) |
|------|----------------------|-----------------|
| 읽기 빈도 | 매우 높음 | 낮음 |
| 변경 빈도 | 낮음 (강사가 가끔 수정) | 요청마다 데이터 변경 |
| 조금 옛날 값을 보여줘도 되나 | 몇 초 정도는 괜찮다 | 안 된다 (정원, 결제 금액) |
| 조회 비용 | 조인/조건이 붙은 무거운 쿼리 | - |
| 캐시 후보 | **O** | X |

즉 **자주 읽히고, 가끔 바뀌고, 잠깐 옛날 값이어도 문제가 없는 데이터**가 캐시 후보다. 마지막 조건이 생각보다 중요했다. 캐시는 "DB와 잠깐 다를 수 있음"을 받아들이는 대가로 속도를 얻는 도구라서, 그 차이를 허용할 수 없는 데이터에는 붙이면 안 된다.

### 요청 흐름을 예측해서 함께 캐싱하기

목록만 캐싱하는 데서 끝나지 않았다. 사용자는 목록을 본 다음 보통 **그 목록에 있는 강좌의 상세**를 누른다. 인기 게시글 Top 10을 본 사람이 인기 게시글 상세로 들어가는 것과 같은 흐름이다. 그래서 상세 조회에도 캐시를 붙였다.

```java
@Transactional(readOnly = true)
@Cacheable("availableCourses")
public List<CourseDTO> findAvailableCourses() {
    log.info("[DB 조회] 수강 가능 강좌 목록");
    slowQuery();
    return courseRepository.findAvailableCourses().stream().map(CourseDTO::from).toList();
}

@Transactional(readOnly = true)
@Cacheable(value = "course", key = "#courseId")
public CourseDTO findCourse(Long courseId) {
    log.info("[DB 조회] 강좌 - courseId={}", courseId);
    slowQuery();
    return CourseDTO.from(courseRepository.findById(courseId).orElseThrow());
}
```

- 목록 메서드는 파라미터가 없어서 키가 `SimpleKey.EMPTY` 하나뿐이다.
- 상세 메서드는 `key = "#courseId"`로 강좌마다 따로 저장된다. (`course` 캐시의 1, 2, 3 ...)

### 캐시에는 엔티티가 아니라 DTO를 넣는다

실습 코드에서 놓치기 쉬운 부분이 반환 타입이었다. 캐시에는 `Course` 엔티티가 아니라 `record`로 만든 `CourseDTO`를 넣는다.

```java
public record CourseDTO(Long courseId, String title, int price,
                        int capacity, int enrolledCount, Course.Status status) {
    public static CourseDTO from(Course course) { ... }
}
```

로컬 캐시는 객체의 **참조**를 그대로 들고 있다. 엔티티는 값이 바뀔 수 있는 객체라서, 캐시에서 꺼낸 엔티티를 누가 수정하면 캐시 안의 값까지 같이 바뀐다. `record`는 불변이라 여러 요청이 동시에 꺼내 써도 안전하다.

## 2. 로컬 캐시와 분산 캐시: 서버가 몇 대인가

캐시 저장소를 어디에 두느냐에 따라 두 가지로 나뉜다.

```mermaid
flowchart LR
    subgraph Local["로컬 캐시"]
        direction TB
        LB1[로드밸런서] --> A1["서버 A<br/>(JVM 안 캐시)"]
        LB1 --> B1["서버 B<br/>(JVM 안 캐시)"]
        A1 --> DB1[(MySQL)]
        B1 --> DB1
    end
    subgraph Dist["분산 캐시"]
        direction TB
        LB2[로드밸런서] --> A2[서버 A]
        LB2 --> B2[서버 B]
        A2 --> R[(Redis)]
        B2 --> R
        A2 --> DB2[(MySQL)]
        B2 --> DB2
    end
```

| 항목 | 로컬 캐시 (Caffeine 등) | 분산 캐시 (Redis 등) |
|------|-------------------------|----------------------|
| 저장 위치 | 애플리케이션 JVM 힙 메모리 | 별도 캐시 서버 |
| 속도 | 가장 빠름 (메서드 호출 수준) | 네트워크 왕복 + 직렬화 비용 |
| 서버 간 공유 | 안 됨. 서버마다 따로 가진다 | 모든 서버가 같은 캐시를 본다 |
| 서버 재시작 | 캐시가 사라진다 | 유지된다 |
| 용량 | 힙 크기에 묶인다 | 캐시 서버만 따로 늘릴 수 있다 |
| 운영 부담 | 라이브러리 추가로 끝 | 인프라 하나가 늘어난다 |

### 서버 관점에서 고르는 기준

로컬 캐시가 문제가 되는 순간은 **서버가 두 대 이상**일 때였다. 뒤에서 볼 `@CacheEvict`는 **그 요청을 받은 서버의 캐시만** 지운다.

1. 강사가 가격을 수정하는 요청이 서버 A로 간다. 서버 A의 캐시는 지워진다.
2. 서버 B의 캐시는 이 사실을 모른다. TTL이 끝날 때까지 옛날 가격을 보여준다.
3. 같은 사용자가 새로고침할 때마다 로드밸런서가 A, B를 번갈아 보내면 가격이 바뀌었다 돌아왔다 한다.

그래서 기준은 이렇게 정리했다.

- **로컬 캐시**: 서버가 한 대이거나, 서버마다 값이 잠깐 달라도 괜찮은 데이터 (코드 테이블, 설정값, 거의 안 바뀌는 데이터). TTL을 짧게 두면 어긋나는 시간도 짧아진다.
- **분산 캐시**: 서버가 여러 대이고, 수정 직후 모든 서버가 같은 값을 보여줘야 하는 데이터. 또는 세션, 토큰처럼 서버끼리 꼭 공유해야 하는 데이터.

## 3. 캐시 Hit/Miss, 갱신/파기, TTL

### 동작 원리: Hit과 Miss

`@Cacheable`은 AOP 프록시로 동작한다. 메서드를 호출하면 프록시가 먼저 캐시를 확인한다.

```mermaid
flowchart LR
    C[컨트롤러] --> P{"프록시:<br/>캐시에 키가 있나?"}
    P -->|Hit| R[캐시 값 바로 반환<br/>메서드 실행 안 함]
    P -->|Miss| M[서비스 메서드 실행<br/>DB 조회]
    M --> S[결과를 캐시에 저장]
    S --> R2[결과 반환]
```

이 구조 때문에 실습에서는 **응답 시간을 서비스가 아니라 컨트롤러에서 쟀다.** 캐시 적중이면 서비스 메서드 자체가 실행되지 않으니, 메서드 안에서 시간을 찍으면 적중했을 때는 아무 로그도 남지 않는다. 프록시 바깥에서 "서비스 호출 전체" 시간을 재야 Hit과 Miss를 비교할 수 있다.

- 첫 번째 `GET /courses`: `[DB 조회]` 로그 + SQL + `slowQuery()` 1초 → 응답이 1초를 넘는다.
- TTL 안에 두 번째 요청: `[DB 조회]`도 SQL도 찍히지 않고 바로 응답한다.

`/courses/compare`는 목록 캐시를 비우고 같은 조회를 두 번 실행한 뒤 스프링의 `StopWatch`로 1회차(미스)와 2회차(적중)를 표로 찍게 만들었다. 1회차에는 `slowQuery()`의 1초가 그대로 들어가고, 2회차에는 메서드가 아예 실행되지 않는 차이가 숫자로 보인다.

### 갱신과 파기: 캐시에서 가장 신경 써야 하는 부분

조회에 캐시를 붙이는 건 어노테이션 하나로 끝났다. 정작 오래 고민한 건 **데이터가 바뀌었을 때 캐시에 남은 옛날 값을 어떻게 처리하느냐**였다. 이 프로젝트에서는 강사가 강좌를 수정(PATCH, PUT)하는 시점에 캐시를 갱신하고 파기하기로 했다.

```java
@Transactional
@Caching(
        put = @CachePut(value = "course", key = "#courseId"),
        evict = @CacheEvict(value = "availableCourses", allEntries = true)
)
public CourseDTO changePrice(Long courseId, int price) {
    Course course = courseRepository.findById(courseId).orElseThrow();
    course.changePrice(price);
    log.info("[강좌] 강좌 수정됨 - courseId={}, price={}", courseId, price);
    return CourseDTO.from(course);
}
```

| 어노테이션 | 동작 | 여기서 쓴 이유 |
|-----------|------|----------------|
| `@CachePut` | 메서드를 **항상 실행**하고 결과로 캐시를 덮어쓴다 (갱신) | 수정한 강좌 한 건의 새 값을 이미 알고 있으니 바로 넣어 둔다 |
| `@CacheEvict` | 캐시를 지운다 (파기). `allEntries = true`면 그 캐시의 모든 키 | 목록은 어떤 항목이 어떻게 바뀌는지 계산하기 번거로우니 통째로 지우고 다음 조회 때 다시 채운다 |
| `@Caching` | 여러 캐시 어노테이션을 한 메서드에 함께 붙일 때 | put과 evict를 동시에 |

갱신(put)과 파기(evict)를 고르는 기준은 이렇게 이해했다.

- **새 값을 정확히 알고 있고 키가 하나**면 갱신. 다음 조회도 바로 적중한다.
- **여러 키에 영향을 주거나 새 값을 만들기 번거로우면** 파기. 다음 조회 한 번은 미스가 나지만 틀린 값을 넣을 위험이 없다.

Caffeine에 `removalListener`를 걸어 두니, 캐시가 지워질 때마다 이유(`cause`)가 콘솔에 찍혀서 이 차이가 눈에 보였다.

```java
.removalListener((key, value, cause) ->
        log.info("[캐시 삭제] key={}, cause={}", key, cause));
```

| cause | 언제 찍히나 |
|-------|-------------|
| `REPLACED` | `@CachePut`이 기존 값을 새 값으로 덮어썼을 때 |
| `EXPLICIT` | `@CacheEvict`로 지웠을 때 |
| `EXPIRED` | TTL이 지나 만료됐을 때 |
| `SIZE` | `maximumSize`를 넘어 밀려났을 때 |

### TTL: 얼마나 살려 둘 것인가

TTL(Time To Live)은 캐시 값이 살아 있는 시간이다. Caffeine 설정은 자바 코드로 했다.

```java
@Bean
public Caffeine<Object, Object> caffeine() {
    return Caffeine.newBuilder()
            .maximumSize(100)                           // 최대 100개
            .expireAfterWrite(Duration.ofSeconds(10))   // TTL : 저장하고 10초가 지나면 만료
            .scheduler(Scheduler.systemScheduler())     // 만료 시각에 바로 정리
            .removalListener((key, value, cause) ->
                    log.info("[캐시 삭제] key={}, cause={}", key, cause));
}
```

`application.yaml`의 `spring.cache.caffeine.spec`으로도 설정할 수 있지만, `removalListener` 같은 콜백은 문자열 spec으로 표현할 수 없어서 빈으로 등록했다. spec을 쓰면 이 빈 설정은 무시된다.

**TTL이 왜 꼭 필요한지는 실습 마지막 시나리오에서 체감했다.** MySQL에서 직접 `UPDATE tbl_course SET price = 99000 WHERE course_id = 2;`를 실행하면, 애플리케이션을 거치지 않았으니 `@CacheEvict`가 실행될 일이 없다. 목록을 바로 조회하면 옛날 가격이 그대로 나오고, `cause=EXPIRED` 로그가 찍힌 뒤에야 새 가격이 보였다. 갱신/파기 로직이 놓친 변경을 **결국 정리해 주는 안전장치가 TTL**이다.

만료 방식은 두 가지가 있다.

| 방식 | 기준 | 특징 |
|------|------|------|
| `expireAfterWrite` | 저장한 시점부터 | 아무리 자주 읽어도 정해진 시간이 지나면 DB를 다시 본다 |
| `expireAfterAccess` | 마지막으로 읽은 시점부터 | 계속 읽히는 값은 만료되지 않아 옛날 값이 오래 남을 수 있다 |

목록처럼 "언젠가는 반드시 DB와 맞춰야 하는" 데이터에는 `expireAfterWrite`가 맞았다.

TTL 길이를 정하는 기준은 결국 트레이드오프다.

- **짧으면**: DB와 금방 맞춰지지만 미스가 잦아져 DB 부하가 다시 늘어난다.
- **길면**: 적중률은 높지만 DB와 다른 옛날 값이 오래 보인다.

그래서 TTL은 **데이터가 얼마나 자주 바뀌는지, 그리고 옛날 값을 얼마 동안까지 보여줘도 괜찮은지**를 보고 정한다. 수정 시점에 `@CacheEvict`/`@CachePut`으로 확실히 정리하고 있다면 TTL은 조금 길게 둬도 되고, 애플리케이션 밖에서 데이터가 바뀔 수 있다면 짧게 둬야 한다.

한 가지 덧붙이면, Caffeine은 만료된 값을 원래 **다음에 캐시를 사용할 때** 정리한다. 요청이 없으면 만료 시각이 지나도 `EXPIRED` 로그가 바로 안 찍힌다. `scheduler(Scheduler.systemScheduler())`를 넣어야 만료 시각에 맞춰 정리돼서 콘솔에서 TTL을 눈으로 확인할 수 있었다.

## 4. Redis 분산 캐시의 장단점

이번 실습은 Caffeine까지였지만, 2번에서 본 "서버가 여러 대일 때의 문제"를 풀려면 Redis 같은 분산 캐시가 필요하다. 다행히 스프링 캐시 추상화 덕분에 `@Cacheable`, `@CachePut`, `@CacheEvict` 코드는 그대로 두고 `CacheManager`만 바뀐다. `spring-boot-starter-data-redis`를 추가하면 스프링 부트가 `RedisCacheManager`를 구성하고, 저장소를 명시하고 싶으면 `spring.cache.type=redis`, TTL은 `spring.cache.redis.time-to-live`로 정한다.

| 구분 | 내용 |
|------|------|
| **장점** | 모든 서버가 같은 캐시를 본다. 서버 A에서 `@CacheEvict`하면 서버 B도 바로 새 값을 본다 |
| | 애플리케이션 서버를 재시작하거나 배포해도 캐시가 남는다. 배포 직후 DB로 요청이 몰리는 걸 줄인다 |
| | 캐시 용량을 애플리케이션 힙과 분리해서 따로 늘릴 수 있다 |
| | 키 단위 TTL, 다양한 자료구조(String, Hash, Sorted Set 등)를 기본으로 제공한다. 랭킹, 세션 저장, 분산 락 같은 용도로도 쓴다 |
| **단점** | 매 조회가 네트워크 왕복이다. 로컬 캐시보다 확실히 느리다 |
| | 객체를 저장할 때 직렬화/역직렬화가 필요하다. DTO 구조를 바꾸면 이미 저장된 값이 역직렬화에 실패할 수 있다 |
| | 운영할 인프라가 하나 더 생긴다. Redis가 죽으면 모든 요청이 DB로 몰리므로 복제(Replication), Sentinel, Cluster 같은 고가용성 구성과 장애 시 대응을 같이 고민해야 한다 |
| | 메모리 기반이라 용량이 차면 정책(`maxmemory-policy`)에 따라 키가 밀려난다. 캐시는 언제든 사라질 수 있다는 전제로 설계해야 한다 |

정리하면 Redis는 **일관성과 공유**를 얻는 대신 **네트워크 비용과 운영 부담**을 내는 선택이다. 그래서 실무에서는 둘을 겹쳐 쓰기도 한다. 거의 안 바뀌는 데이터는 로컬 캐시(L1), 서버 간에 맞춰야 하는 데이터는 Redis(L2)에 두는 식이다.

## 배운 점

- 캐시는 **요구사항에서 출발**한다. 자주 읽히고, 가끔 바뀌고, 잠깐 옛날 값이어도 되는 데이터가 후보다.
- 조회에 캐시를 붙이는 건 쉽다. 어려운 건 **언제 갱신하고 언제 파기할지**다.
- TTL은 성능 옵션이기 전에 **놓친 변경을 정리하는 안전장치**다. 길이는 변경 빈도와 옛날 값 허용 시간으로 정한다.
- 로컬 캐시는 서버가 늘어나는 순간 서버마다 값이 어긋난다. 그 시점이 분산 캐시를 고민할 때다.

## 더 학습하면 좋은 개념

- **캐시 전략 (Cache-Aside, Write-Through, Write-Behind)** — 이번에 쓴 `@Cacheable`은 Cache-Aside(Look-Aside) 방식이다. 다른 전략과 비교하면 갱신/파기 시점을 고르는 기준이 더 명확해진다.
- **Cache Stampede (Thundering Herd)** — 인기 키의 TTL이 끝나는 순간 많은 요청이 동시에 미스가 나서 DB로 몰리는 현상. `@Cacheable(sync = true)`나 만료 시간 분산(jitter)으로 완화할 수 있다.
- **프록시 기반 AOP의 self-invocation 문제** — `@Cacheable`도 프록시로 동작하므로 같은 클래스 안에서 메서드를 직접 호출하면 캐시가 적용되지 않는다. `@Transactional`, `@Async`와 같은 원리다.
- **Caffeine의 Window TinyLFU** — `maximumSize`를 넘었을 때 단순히 오래된 것(LRU)이 아니라 최근성과 빈도를 함께 보고 밀어낼 값을 고른다. 적중률이 높은 이유를 이해할 수 있다.
- **Redis Pub/Sub을 이용한 로컬 캐시 무효화** — 로컬 캐시의 속도는 살리면서, 한 서버에서 수정이 일어나면 다른 서버의 로컬 캐시도 지우도록 알리는 방법.

## 참고 자료

- [Spring Framework Reference - Cache Abstraction](https://docs.spring.io/spring-framework/reference/integration/cache.html)
- [Spring Boot Reference - Caching](https://docs.spring.io/spring-boot/reference/io/caching.html)
- [Caffeine Wiki](https://github.com/ben-manes/caffeine/wiki)
- [Redis Docs - Key eviction](https://redis.io/docs/latest/develop/reference/eviction/)

---
layout: post
title: "테스트가 개발 DB를 건드리고 있었다: OS 환경 변수를 이기는 EnvironmentPostProcessor 가드"
date: 2026-11-25 18:35:00 +0900
description: "팀 프로젝트의 백엔드 테스트가 .env의 개발 DB를 그대로 쓰고 있었고, 일부 테스트는 모든 매장의 데이터를 바꾸는 메서드를 불렀다. 테스트 전용 application.yaml로 막으려 했지만 Spring에서는 OS 환경 변수가 설정 파일보다 우선해 막히지 않았다. 테스트 전용 EnvironmentPostProcessor로 DB 주소를 가장 앞선 속성으로 고정하고, DB 이름 규칙과 연결 확인으로 실수하면 바로 실패하게 만든 과정을 정리했다."
categories: [Troubleshooting]
tags: [spring-boot, test, mysql, docker, environment-variable]
mermaid: true
---

## 들어가며

뷰티샵 고객관리 서비스 Keepsy를 팀으로 만들면서 Spring Boot 4 · MySQL 8.4 · Docker Compose로 로컬 환경을 구성했다. 실제 값은 저장소 루트의 `.env` 하나에 두고, 백엔드는 `spring.config.import`로 그 파일을 읽는다.

```yaml
# application.yaml (발췌)
spring:
  config:
    import: optional:file:../.env[.properties]
```

편하게 쓰던 구조였는데, 어느 날 점검 목록에 이런 항목이 올라왔다.

> 백엔드 테스트가 개발 DB를 그대로 쓴다.

## 문제 상황

`./gradlew test`를 돌리면 테스트도 `.env`를 읽는다. 즉 **테스트가 개발 DB에 붙어 있었다.** 테스트마다 자기 매장을 만들고 지우도록 짜 두었기 때문에 그동안은 티가 나지 않았다. 그런데 일부 테스트는 매장을 가리지 않는 메서드를 불렀다.

| 메서드 | 하는 일 | 개발 DB에서 돌면 |
| --- | --- | --- |
| `deliverPending()` | 모든 매장의 발송 대기 메시지를 처리 | 개발 · 시연용 캠페인 메시지 상태가 바뀜 |
| `purgeExpired()` | 보관 기간이 지난 접근 로그를 파기 | 개발 DB의 로그가 지워짐 |

사진 업로드 테스트도 같은 방식으로 `.env`의 사진 저장 경로에 파일을 만들었다. 시연용 데이터가 테스트 한 번에 바뀔 수 있는 상태였다.

## 첫 시도: 테스트 전용 설정 파일

처음 떠올린 방법은 단순했다. 테스트 클래스패스에 `config/application.yaml`을 두고 DB 주소를 테스트 DB로 덮어쓰는 것이다. Docker Compose에는 테스트 전용 MySQL을 하나 더 띄웠다.

```yaml
# compose.yaml (발췌)
mysql-test:
  image: mysql:8.4
  profiles: [test]
  ports:
    - "127.0.0.1:3307:3306"
  tmpfs:
    - /var/lib/mysql   # 데이터는 메모리에만. 컨테이너를 내리면 사라진다
```

테스트는 통과했다. 그런데 "정말 막혔나?"를 확인하려고 위험한 환경 변수를 일부러 걸고 다시 돌려 봤다.

```bash
APP_STORAGE_DIR=<가짜 개발 경로> \
SPRING_DATASOURCE_URL=jdbc:mysql://127.0.0.1:3399/not_test \
./gradlew test --tests PhotoUploadTest
```

결과는 실패였다. 사진은 가짜 개발 경로에 생겼고, DB는 3399 포트로 연결을 시도했다. **테스트 전용 설정 파일이 OS 환경 변수에 졌다.**

## 원인: Spring Boot 설정 우선순위

Spring Boot 공식 문서의 Externalized Configuration은 속성의 우선순위를 정해 둔다. 아래는 이 문제와 관련된 부분만 낮은 것부터 뽑은 것이다.

| 낮음 → 높음 | 속성 출처 |
| --- | --- |
| 1 | Config data (`application.yaml`, `spring.config.import`로 읽은 `.env` 포함) |
| 2 | OS 환경 변수 |
| 3 | Java 시스템 속성 |
| 4 | 명령줄 인자 |
| 5 | 테스트의 `@TestPropertySource` 등 |

테스트 클래스패스의 `config/application.yaml`도 결국 Config data다. 그래서 팀원 PC에 `SPRING_DATASOURCE_URL` 같은 환경 변수가 걸려 있으면 그쪽이 이긴다. `.env`보다는 앞서도 OS 환경 변수보다는 뒤에 있는 셈이다.

다른 방법도 몇 가지 검토했다.

| 방법 | 안 쓴 이유 |
| --- | --- |
| 테스트용 `application.yaml` | OS 환경 변수에 진다 (위에서 재현) |
| Gradle `test { environment ... }` | IntelliJ에서 JUnit으로 바로 돌리면 적용되지 않는다 |
| 테스트 클래스마다 `@TestPropertySource` | 우선순위는 충분하지만, 새 테스트 클래스가 빠뜨리면 그 클래스만 보호받지 못한다 |

필요한 건 "어떤 테스트든, 어떻게 실행하든 항상 적용되고, 무엇보다 앞서는" 설정이었다.

## 해결: 테스트 전용 EnvironmentPostProcessor

`EnvironmentPostProcessor`는 애플리케이션 컨텍스트를 만들기 전에 `Environment`를 손볼 수 있는 확장 지점이다. `META-INF/spring.factories`에 등록하는데, 이 파일을 **테스트 리소스에만** 두면 테스트에서만 동작한다.

```properties
# backend/src/test/resources/META-INF/spring.factories
org.springframework.boot.EnvironmentPostProcessor=com.tuktaklab.keepsy.support.TestDatabaseGuard
```

> Spring Boot 4에서는 인터페이스가 `org.springframework.boot.EnvironmentPostProcessor`로 옮겨졌다. 3.x 예제는 `org.springframework.boot.env` 패키지를 쓰니, 버전에 맞게 import와 등록 키를 확인한다.

가드는 세 가지를 한다.

```mermaid
flowchart TD
    A[테스트 시작] --> B{DB 이름이 _test로 끝나는가?}
    B -->|아니오| X1[바로 실패: 개발 DB 보호]
    B -->|예| C{테스트 DB에 TCP 연결되는가?}
    C -->|아니오| X2[바로 실패: 띄우는 명령 안내]
    C -->|예| D[DB 주소 · 사진 경로를 가장 앞선 속성으로 추가]
    D --> E[컨텍스트 생성 · 테스트 실행]
```

핵심 코드는 다음과 같다 (실제 코드에서 데모 DB 분기 · 계정 속성 · 연결 확인 메서드를 빼고 단순화했다).

```java
public class TestDatabaseGuard implements EnvironmentPostProcessor, Ordered {

    @Override
    public void postProcessEnvironment(ConfigurableEnvironment env, SpringApplication app) {
        String host = env.getProperty("MYSQL_TEST_HOST", "127.0.0.1");
        int port = Integer.parseInt(env.getProperty("MYSQL_TEST_PORT", "3307"));
        String database = env.getProperty("MYSQL_TEST_DATABASE", "keepsy_test");
        if (!database.endsWith("_test")) {
            throw new IllegalStateException(
                    "테스트 DB 이름은 _test로 끝나야 합니다 (개발 DB 보호): " + database);
        }
        requireReachable(host, port);

        env.getPropertySources().addFirst(new MapPropertySource("keepsyTestDatabase", Map.of(
                "spring.datasource.url", "jdbc:mysql://%s:%d/%s".formatted(host, port, database),
                "APP_STORAGE_DIR", "build/test-photos")));
    }

    /** .env(config data)를 읽은 뒤에 실행해 그 값보다 앞에 둔다 */
    @Override
    public int getOrder() {
        return Ordered.LOWEST_PRECEDENCE;
    }
}
```

포인트는 두 군데다.

- **`addFirst`**: `PropertySource` 목록의 맨 앞에 넣으면 OS 환경 변수 · 시스템 속성보다 먼저 조회된다. 우선순위 표의 어느 칸에 들어가는지 고민하는 대신, 목록 자체의 맨 앞을 차지한다.
- **`getOrder()`가 `LOWEST_PRECEDENCE`**: 여러 `EnvironmentPostProcessor` 중 가장 늦게 실행된다. `.env`를 읽는 Config data 처리가 끝난 뒤에 실행돼야 그 값을 읽을 수 있고, 그 뒤에 `addFirst`로 앞에 설 수 있다.

### 실수하면 늦게가 아니라 바로 실패하게

DB 이름 규칙(`_test`로 끝남)은 실수로 `MYSQL_TEST_DATABASE=keepsy`처럼 개발 DB 이름을 넣었을 때 막아 준다. 연결 확인은 테스트 DB 컨테이너를 안 띄웠을 때를 위한 것이다. 이게 없으면 HikariCP가 연결을 기다리다 테스트 수백 개가 각자 실패해서 원인을 찾기 어렵다. 2초 안에 TCP 연결이 안 되면 바로 이런 메시지를 낸다.

```text
test DB(127.0.0.1:3307)에 연결할 수 없습니다.
저장소 루트에서 `docker compose --profile test up -d --wait mysql-test`로 띄워 주세요
```

## 결과

같은 재현 명령을 다시 돌렸다.

| 확인 | 수정 전 | 수정 후 |
| --- | --- | --- |
| `APP_STORAGE_DIR`을 가짜 개발 경로로 | 그 경로에 사진 생성 | `build/test-photos`에만 생성 |
| `SPRING_DATASOURCE_URL`을 다른 DB로 | 그 DB로 연결 시도 | 테스트 DB로 연결, 테스트 통과 |
| `MYSQL_TEST_DATABASE=keepsy` | (해당 없음) | 시작 전에 실패 |
| 테스트 DB 컨테이너를 멈춘 채 실행 | (개발 DB에 붙음) | 약 12초 만에 안내 메시지와 함께 실패 |
| 전체 빌드 `./gradlew build` | - | 테스트 615개 통과, 약 1분 37초 |

테스트 DB는 `tmpfs`라 매번 깨끗한 상태로 시작하고, 개발 DB 볼륨과 섞이지 않는다. CI에서도 서비스 컨테이너의 DB 이름을 `keepsy_test`로 바꾸고 `MYSQL_TEST_*` 환경 변수만 넘기도록 맞췄다.

같은 작업에서 개발 서버와 DB를 `127.0.0.1`에만 열도록 바꿨는데, 이때 하나 더 걸렸다. Next.js 개발 서버의 rewrites 대상을 `localhost:8080`으로 두면 `localhost`가 IPv6 `::1`로 풀릴 때 IPv4 루프백에만 열린 백엔드에 닿지 않는다. 그래서 대상도 `127.0.0.1:8080`으로 적었다.

## 배운 점

- "설정 파일로 덮어썼다"는 "모든 실행 환경에서 덮어썼다"가 아니다. 우선순위 표에서 내 설정이 어느 칸에 있는지 확인해야 한다.
- 막았다고 믿기 전에 **막혀야 하는 상황을 일부러 만들어** 돌려 본다. 첫 시도는 정상 실행에서는 통과했기 때문에, 재현해 보지 않았으면 그대로 머지됐을 것이다.
- 위험한 실수는 경고보다 빠른 실패가 낫다. 이름 규칙과 연결 확인 두 줄이 팀원 모두의 로컬 DB를 지켜 준다.

## 더 학습하면 좋은 개념

- **`@DynamicPropertySource`** — 테스트 실행 중에 값을 정하는 속성 등록 방법. Testcontainers와 함께 쓰면 컨테이너가 받은 임의 포트를 주입할 수 있다.
- **Testcontainers** — 테스트 코드가 DB 컨테이너를 직접 띄우고 내린다. "테스트 DB를 먼저 띄우세요" 단계를 없앨 수 있다.
- **Spring Boot Config Data API** — `spring.config.import`가 어떤 순서로 파일을 읽고, 프로필별 파일이 어떻게 겹치는지.

## 참고 자료

- [Spring Boot Reference - Externalized Configuration](https://docs.spring.io/spring-boot/reference/features/external-config.html)
- [Spring Boot How-to - Customize the Environment or ApplicationContext Before It Starts](https://docs.spring.io/spring-boot/how-to/application.html#howto.application.customize-the-environment-or-application-context)
- [Docker Docs - Compose file reference: services (ports, tmpfs, profiles)](https://docs.docker.com/reference/compose-file/services/)

---
layout: post
title: "오류가 바뀌면 한 칸 나아간 것이다: 게시판을 컨테이너로 옮기며 읽은 오류 다섯 개"
date: 2026-12-30 11:20:00 +0900
description: "Spring, Next.js, MySQL로 된 게시판을 Docker로 옮겼다. 백엔드 이미지 하나를 실행하며 만난 오류 다섯 개를 따라가면서 네트워크, 볼륨, Compose, .env가 각각 어떤 문제를 푸는지 정리했다. 컨테이너를 지웠다 만들며 데이터가 남는지, 캐시가 어디서 끊기는지도 확인했다."
categories: [Exploration]
tags: [deploy]
mermaid: true
---

## 들어가며

Docker 수업 첫날, Spring과 Next.js, MySQL로 된 게시판을 컨테이너로 옮겼다. 마지막에는 `docker compose up -d` 한 줄로 전부 켜지지만, 거기까지는 백엔드 이미지 하나를 조건만 바꿔 가며 여러 번 실행했다.

그 과정에서 눈에 띈 것은 **오류 메시지가 바뀌는 순서**였다. 실패할 때마다 메시지가 달라졌고, 달라진 메시지가 다음에 필요한 것을 알려 줬다.

```mermaid
flowchart TD
    A["url attribute is not specified"] -->|DB 주소를 넣음| B["Communications link failure"]
    B -->|같은 네트워크 + 컨테이너 이름| C["missing table: posts"]
    C -->|SQL 파일을 연결| D["Started BoardApplication"]
```

## 이미지에는 앱만 들어 있다

이미지는 앱과 실행 환경을 묶은 **틀**이고, 컨테이너는 그 틀로 만든 **실행 중인 앱**이다. 백엔드 이미지를 만들어 바로 실행해 봤다.

```bash
docker build -t board-backend .
docker run --rm board-backend
```

```text
APPLICATION FAILED TO START
Failed to configure a DataSource: 'url' attribute is not specified
```

이미지에는 DB 주소가 없으니 당연한 실패다. 그리고 없어야 맞다. 주소를 이미지에 적어 두면 내 PC와 서버에서 같은 이미지를 쓸 수 없다. **환경마다 다른 값은 컨테이너를 만들 때 밖에서 넣는다.**

## localhost는 내 PC가 아니다

MySQL 컨테이너를 켜고, 환경 변수로 DB 주소를 넣었다.

```text
SPRING_DATASOURCE_URL=jdbc:mysql://localhost:3306/app
```

```text
Caused by: ... Communications link failure
Caused by: java.net.ConnectException: Connection refused
```

주소는 받았는데 그곳에 MySQL이 없다. 컨테이너는 저마다 독립된 네트워크를 가지므로, 백엔드 컨테이너 안에서 `localhost`는 내 PC가 아니라 **백엔드 자신**이다.

두 컨테이너를 직접 만든 네트워크에 넣으면 컨테이너 이름을 주소로 쓸 수 있다.

```bash
docker network create board-net
# 두 컨테이너 모두 --network board-net 으로 실행
```

```text
SPRING_DATASOURCE_URL=jdbc:mysql://mysql:3306/app
```

```text
Schema validation: missing table [posts]
```

또 실패했지만 이번에는 **DB에 접속한 뒤에** 나온 오류다. `ddl-auto: validate`로 둔 Hibernate가 테이블을 확인하다가 멈췄다.

여기서 헷갈리기 쉬운 것이 `-p`다. MySQL의 포트를 밖으로 열지 않았는데도 접속됐다.

| 누가 접속하나 | 필요한 것 |
|---|---|
| 컨테이너 → 컨테이너 | 같은 네트워크 |
| 내 PC의 브라우저 → 컨테이너 | `-p 내PC포트:컨테이너포트` |

Dockerfile의 `EXPOSE`는 어느 쪽도 해 주지 않는다. 이 앱이 쓰는 포트를 적어 둔 문서에 가깝다.

## 컨테이너를 지우면 데이터는 어디로 갈까

MySQL 이미지는 DB를 처음 만들 때 `/docker-entrypoint-initdb.d` 폴더의 SQL을 이름순으로 실행한다. 여기에 파일을 연결해 테이블과 샘플 글 3개를 만들었다.

```bash
-v "${PWD}/db/schema.sql:/docker-entrypoint-initdb.d/1-schema.sql:ro"
-v "${PWD}/db/data.sql:/docker-entrypoint-initdb.d/2-data.sql:ro"
```

그다음 글을 하나 지우고, 컨테이너를 삭제한 뒤 같은 명령으로 다시 만들었다.

| | 처음 | 글 1개 삭제 | 컨테이너를 다시 만든 뒤 |
|---|---|---|---|
| 이름 있는 볼륨 없음 | 3 | 2 | **3** |
| `-v mysql-data:/var/lib/mysql` | 3 | 2 | **2** |

볼륨이 없을 때는 지운 글이 되살아났다. 데이터를 지킨 것이 아니라, 새 DB가 만들어지면서 SQL이 처음부터 다시 실행된 것이다. MySQL이 데이터를 쌓는 폴더를 이름 있는 볼륨에 연결하자 새 컨테이너가 그 데이터를 이어서 썼다.

이제 주소, 네트워크, 테이블이 모두 갖춰졌고 `Started BoardApplication`이 찍혔다.

## Compose는 이 과정을 파일로 옮긴 것

컨테이너 두 개를 켜는 데 긴 명령을 순서대로 입력하고, MySQL이 준비될 때까지 기다려야 했다. Compose 파일에는 앞에서 직접 하던 일이 그대로 들어 있다.

| 직접 하던 일 | `compose.yaml` |
|---|---|
| `docker build` | `build:` |
| `-e`, `-v`, `-p` | `environment:`, `volumes:`, `ports:` |
| 네트워크를 만들고 연결 | 자동. 서비스 이름이 주소가 됨 |
| MySQL이 준비될 때까지 기다리기 | `healthcheck:` + `depends_on:` |

마지막 줄이 중요하다. `depends_on`에 서비스 이름만 적으면 컨테이너가 **켜지는 순서**만 맞춘다. MySQL이 접속을 받을 수 있을 때까지 기다리게 하려면 조건을 함께 적어야 한다.

```yaml
backend:
  depends_on:
    mysql: { condition: service_healthy }
```

프론트엔드와 nginx까지 더한 최종 모습은 이렇다. 밖으로 포트를 연 것은 nginx 하나뿐이라, 내 PC에서 `localhost:8080`으로 백엔드에 바로 접속할 수 없다.

```mermaid
flowchart LR
    U[브라우저] -->|8000| N[nginx]
    N -->|"/api/*"| B[backend:8080]
    N -->|나머지| F[frontend:3000]
    B --> M[(mysql:3306)]
```

## 비밀번호는 NO와 YES로 구분한다

`compose.yaml`은 저장소에 올라가므로 비밀번호를 적을 수 없다. 값은 `.gitignore`에 넣은 `.env`에 두고, 파일에는 이름만 남겼다.

```yaml
SPRING_DATASOURCE_PASSWORD: "${DB_PASSWORD:?.env 파일에 DB_PASSWORD를 적어 주세요}"
```

`:?`를 쓰면 값이 없을 때 Compose가 안내 문구를 보여 주고 멈춘다. 이 장치를 통과한 뒤의 문제도 일부러 만들어 봤다.

| 상황 | 메시지 | 뜻 |
|---|---|---|
| 비밀번호를 빼고 백엔드 실행 | `Access denied ... (using password: NO)` | 전달되지 않음 |
| 이미 쓰던 DB에서 `.env`의 비밀번호만 변경 | `Access denied ... (using password: YES)` | 전달됐지만 틀림 |

똑같은 `Access denied`인데 괄호 안의 한 단어로 볼 곳이 달라진다. `NO`면 설정이 이어지는 길을, `YES`면 값을 의심하면 된다.

두 번째 상황은 실제로도 겪기 쉽다. MySQL 이미지의 비밀번호 환경 변수는 **DB를 처음 만들 때만** 쓰인다. 볼륨에 DB가 남아 있으면 `.env`를 바꿔도 MySQL은 예전 비밀번호를 그대로 쓴다. 이때 MySQL은 `healthy`인데 백엔드만 종료됐고, 브라우저가 받은 것은 502였다.

`.env`를 고친 뒤 적용하는 명령도 정해져 있다. `APP_ENV`를 `local`에서 `student`로 바꾸고 비교했다.

| 명령 | 컨테이너 안의 값 |
|---|---|
| `docker compose restart backend` | `local` |
| `docker compose up -d` | `student` |

환경 변수는 컨테이너를 **만들 때** 정해진다. `restart`는 있던 컨테이너를 껐다 켤 뿐이고, `up -d`는 바뀐 설정으로 새로 만든다.

## 캐시는 바뀐 줄부터 끊긴다

Dockerfile은 두 단계로 나눴다. JDK로 jar를 만들고, 최종 이미지에는 JRE와 jar만 담는다.

```dockerfile
FROM eclipse-temurin:21-jdk AS build
WORKDIR /app
COPY gradlew build.gradle settings.gradle ./
COPY gradle ./gradle
RUN sed -i 's/\r$//' gradlew && chmod +x gradlew
RUN ./gradlew dependencies --no-daemon
COPY src ./src
RUN ./gradlew bootJar --no-daemon

FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=build /app/build/libs/*.jar app.jar
RUN mkdir uploads && chown 1000 uploads
USER 1000
CMD ["java", "-jar", "app.jar"]
```

소스를 설정 파일보다 아래에서 복사하는 이유는 캐시 때문이다. Java 파일 끝에 주석 한 줄을 넣고 다시 빌드해 봤다.

| 단계 | 결과 |
|---|---|
| 설정 파일 복사 ~ `gradlew dependencies` | `CACHED` |
| `COPY src ./src` | 다시 실행 |
| `gradlew bootJar` | 다시 실행 (59.4초) |
| `COPY --from=build ... app.jar` | **`CACHED`** |

눈여겨볼 것은 마지막 줄이다. 바로 앞에서 jar를 새로 만들었는데 복사는 캐시를 썼다. `COPY`의 캐시는 복사할 파일의 체크섬으로 판단하고, 수정 시각은 보지 않는다. 주석은 컴파일 결과에 남지 않으니 **새로 만든 jar가 이전과 같은 파일**이었던 것이다.

"바뀐 줄 아래는 모두 다시 실행된다"는 규칙은 같은 단계 안의 이야기였다. 단계를 나누면 다음 단계는 앞 단계의 과정이 아니라 **결과물**이 달라졌는지를 본다.

아쉬운 점도 보였다. `gradlew dependencies`는 라이브러리 목록만 확인해서, 라이브러리 파일은 `bootJar`를 실행할 때마다 다시 받는다. BuildKit의 캐시 마운트로 Gradle 캐시 폴더를 남기면 줄일 수 있을 것 같다. 아직 해 보지는 않았다.

## 다음에 이어질 것

이번 구성은 내 PC 안의 작은 서버실이었다. 다음 수업에서는 같은 이미지를 AWS로 옮긴다.

| 내 PC | AWS |
|---|---|
| nginx | ALB |
| 백엔드, 프론트엔드 컨테이너 | EC2 |
| MySQL 컨테이너와 볼륨 | RDS |
| 사진을 보관하는 볼륨 | S3 |
| `.env` | Secrets Manager |

도구는 바뀌어도 질문은 그대로일 것이다. 주소를 받았는가, 그곳까지 닿는가, 필요한 것이 준비됐는가, 비밀번호가 맞는가.

## 마무리

백엔드는 매번 똑같이 꺼졌지만, `url`이 없다는 오류와 테이블이 없다는 오류 사이에는 주소와 네트워크라는 두 칸이 있었다.

오류가 났을 때 먼저 볼 것은 "아직도 안 되나?"가 아니라 **"아까와 같은 오류인가?"** 다.

## 참고 자료

- [Docker Docs - Bridge network driver](https://docs.docker.com/engine/network/drivers/bridge/)
- [Docker Docs - Volumes](https://docs.docker.com/engine/storage/volumes/)
- [Docker Docs - Control startup and shutdown order in Compose](https://docs.docker.com/compose/how-tos/startup-order/)
- [Docker Docs - Compose file interpolation](https://docs.docker.com/reference/compose-file/interpolation/)
- [Docker Docs - docker compose restart](https://docs.docker.com/reference/cli/docker/compose/restart/)
- [Docker Docs - Build cache invalidation](https://docs.docker.com/build/cache/invalidation/)
- [Docker Docs - Multi-stage builds](https://docs.docker.com/build/building/multi-stage/)
- [Docker Docs - Dockerfile reference](https://docs.docker.com/reference/dockerfile/)
- [Docker Hub - MySQL 공식 이미지](https://hub.docker.com/_/mysql)

---
layout: post
title: "싱글톤인데 인스턴스가 두 개 생겼다: static, final, 그리고 게으른 초기화의 경쟁 상태"
date: 2026-10-06 12:27:00 +0900
description: "static 키워드, 싱글톤 패턴의 이른 초기화(Eager)와 게으른 초기화(Lazy), final을 배웠다. 실습의 LazySingleton은 getInstance()를 두 번 불러 hashCode가 같은 걸로 싱글톤을 확인했다. 그런데 16개 스레드가 동시에 getInstance()를 부르는 시도를 2000번 해 보니 7번은 인스턴스가 두 개 이상 생겼다. if (lazy == null) 검사와 생성 사이의 틈이 원인이었고, synchronized를 붙이니 0번이 됐다."
categories: [Exploration]
tags: [java, static, singleton, final, thread]
---

## 들어가며

캡슐화 다음 시간에는 `static`, 싱글톤 패턴, `final`을 배웠다. 셋 다 "객체 하나하나"가 아니라 **"클래스 단위로, 혹은 한 번만"**이라는 생각과 관련된 키워드다.

싱글톤 실습은 `getInstance()`를 두 번 호출해서 `hashCode()`가 같으면 "인스턴스가 하나다"라고 확인하는 걸로 끝났다. 그런데 그 확인은 `main` 스레드 하나에서 순서대로 두 번 부른 결과였다. 정리하면서 **여러 스레드가 동시에** 부르면 어떻게 되는지 실험해 봤다.

## static: 객체가 아니라 클래스에 붙는 값

```java
public class StaticFieldTest {
    private int nonStaticInt;
    private static int staticInt;

    public void increaseNonStatic() { this.nonStaticInt++; }
    public void increaseStatic()    { StaticFieldTest.staticInt++; }
}
```

```java
StaticFieldTest st1 = new StaticFieldTest();
st1.increaseNonStatic();
st1.increaseStatic();

StaticFieldTest st2 = new StaticFieldTest();
```

```text
st1.getNonStaticInt() = 1
static 변수 값 확인 : 1
st2.getNonStaticInt() = 0      ← 새 객체는 0부터
static 변수 값 확인 : 1        ← 클래스에 하나뿐이라 그대로
```

`nonStaticInt`는 객체마다 따로 있다. `staticInt`는 클래스에 **하나만** 있고 모든 객체가 같이 본다. 수업 메모의 표현대로 static은 "일반적인 객체의 생명주기와는 다른 생명주기"를 가진다. 클래스가 로딩될 때 만들어지고 프로그램이 끝날 때까지 남는다.

## 싱글톤: static으로 "하나만"을 강제하기

static이 클래스에 하나뿐이라는 성질을 이용하면 **인스턴스를 하나만** 만들게 강제할 수 있다.

```java
// 이른 초기화: 클래스가 로딩될 때 바로 만든다
public class EagerSingleton {
    private static EagerSingleton eager = new EagerSingleton();
    private EagerSingleton() {}
    public static EagerSingleton getInstance() { return eager; }
}

// 게으른 초기화: 처음 요청할 때 만든다
public class LazySingleton {
    private static LazySingleton lazy;
    private LazySingleton() {}

    public static LazySingleton getInstance() {
        if (lazy == null) {
            lazy = new LazySingleton();
        }
        return lazy;
    }
}
```

생성자를 `private`으로 막아서 밖에서 `new`를 못 하게 하고, 유일한 인스턴스는 `static` 필드에 둔다. 실습에서는 이렇게 확인했다.

```java
LazySingleton lazy1 = LazySingleton.getInstance();
LazySingleton lazy2 = LazySingleton.getInstance();
System.out.println(lazy1.hashCode());   // 같은 값
System.out.println(lazy2.hashCode());
```

## 실험: 동시에 부르면?

`LazySingleton.getInstance()`를 16개 스레드가 **같은 순간에** 호출하게 했다. `CountDownLatch`로 출발선을 맞추고, 돌려받은 객체가 몇 종류인지 셌다. 한 번 시도할 때마다 리플렉션으로 `lazy` 필드를 `null`로 되돌려서 "아직 아무도 안 만든 상태"부터 다시 시작했다. 이걸 2000번 반복했다(실험용 코드).

```java
for (int i = 0; i < 2000; i++) {
    lazyField.set(null, null);                          // 처음 상태로
    CountDownLatch start = new CountDownLatch(1);
    for (int k = 0; k < 16; k++) {
        pool.submit(() -> { start.await(); return LazySingleton.getInstance(); });
    }
    start.countDown();                                  // 16개 동시 출발
    // 돌려받은 객체의 identityHashCode 종류가 2개 이상이면 카운트
}
```

```text
LazySingleton: 2000회 중 인스턴스가 2개 이상 생긴 횟수 = 7
```

**7번**은 싱글톤이 깨졌다. 0.35%라서 순서대로 두 번 불러 보는 실습으로는 절대 보이지 않는다.

### 왜 깨질까

문제는 이 두 줄 사이의 틈이다.

```java
if (lazy == null) {               // ① 검사
    lazy = new LazySingleton();   // ② 생성
}
```

```text
스레드 A: ① lazy == null → true
스레드 B: ① lazy == null → true    (A가 아직 ②를 안 했음)
스레드 A: ② lazy = 객체1
스레드 B: ② lazy = 객체2          (덮어씀)
→ A는 객체1, B는 객체2를 돌려받는다
```

"검사하고 → 행동하기(check-then-act)"가 한 번에 일어나지 않으면, 그 사이에 다른 스레드가 같은 검사를 통과할 수 있다. static 필드는 모든 스레드가 **나눠 쓰는 메모리**라서 이런 일이 생긴다. 스레드끼리 메모리를 나눠 쓸 때와 아닐 때의 차이는 [데드락·IPC 글]({{ site.baseurl }}/posts/deadlock-ipc/)에서 더 다뤘다.

### 고친 버전

`getInstance()`를 한 번에 한 스레드만 실행하게 하면 틈이 사라진다(실험용 코드).

```java
public static synchronized SyncLazy getInstance() {
    if (lazy == null) lazy = new SyncLazy();
    return lazy;
}
```

```text
synchronized LazySingleton: 2000회 중 2개 이상 = 0
```

이른 초기화(`EagerSingleton`)는 처음부터 이 문제가 없다. 클래스 로딩은 JVM이 한 번만, 스레드 안전하게 해 주기 때문이다. "처음 쓸 때까지 만들지 않는다"는 장점이 꼭 필요하지 않다면 이른 초기화가 단순하고 안전하다.

| 방식 | 생성 시점 | 동시 호출 시 | 비용 |
|------|-----------|--------------|------|
| Eager | 클래스 로딩 | 안전 | 안 써도 만들어 둠 |
| Lazy (실습 코드) | 첫 호출 | **깨질 수 있음** (2000회 중 7회) | — |
| Lazy + `synchronized` | 첫 호출 | 안전 | 호출마다 락 |
| 홀더 클래스 방식 | 첫 호출 | 안전 (클래스 로딩 이용) | 락 없음 |

## final: 한 번만 대입

같은 시간에 배운 `final`은 **값을 한 번만** 넣을 수 있게 한다.

```java
private final int NON_STATIC_NUM = 1;     // 선언과 동시에
private final int NON_STATIC_NUM2;        // 또는 생성자에서 반드시

public FinalFieldTest(int num) {
    this.NON_STATIC_NUM2 = num;
}
```

이것도 이번 주제와 연결된다. 위 표의 `EagerSingleton`에서 `eager` 필드를 `private static final`로 선언하면, 클래스 안에서도 실수로 다른 인스턴스로 바꿔 끼울 수 없다. 싱글톤의 "하나만"을 컴파일러가 한 번 더 보장해 준다. 실습 코드는 `final` 없이 `private static`이었다.

## 정리

- `static` 필드는 클래스에 하나뿐이고 모든 객체(그리고 모든 스레드)가 공유한다.
- 싱글톤은 `private` 생성자 + `static` 필드로 인스턴스를 하나로 강제한다.
- 게으른 초기화의 `if (lazy == null) { lazy = new ...; }`는 동시에 호출되면 깨질 수 있다. 16스레드 동시 호출 2000회 중 7회 인스턴스가 여러 개 생겼다.
- `synchronized`나 이른 초기화, 홀더 클래스 방식으로 막는다. `synchronized`를 붙이니 0회가 됐다.
- 한 스레드에서 두 번 불러 같은 `hashCode`가 나오는 건 "싱글톤이다"의 증명이 아니다.

## 더 학습하면 좋은 개념

- **홀더 클래스(Initialization-on-demand holder) 방식** — 내부 static 클래스의 로딩 시점을 이용해 락 없이 게으른 초기화를 한다. 왜 안전한지 JVM 클래스 초기화 규칙과 함께 보면 좋다.
- **`volatile`과 더블 체크 락킹** — `synchronized`의 비용을 줄이려는 유명한 패턴이다. `volatile` 없이 쓰면 왜 여전히 위험한지가 메모리 가시성 공부의 좋은 출발점이다.
- **enum 싱글톤** — 직렬화와 리플렉션 공격까지 막아 주는 방식이다. 이번 실험처럼 리플렉션으로 필드를 건드리는 게 enum에서는 왜 안 되는지 확인해 볼 만하다.
- **Spring Bean의 싱글톤** — Spring 컨테이너가 Bean을 하나만 만들어 관리하는 방식은 이 패턴과 다르다. 생성은 컨테이너가 한 번만 하지만, 그 Bean에 상태를 두면 여러 요청 스레드가 공유한다는 점은 같다.

## 참고 자료

- [The Java Tutorials - Understanding Class Members (static)](https://docs.oracle.com/javase/tutorial/java/javaOO/classvars.html)
- [The Java Tutorials - Synchronized Methods](https://docs.oracle.com/javase/tutorial/essential/concurrency/syncmeth.html)
- [Java Language Specification - Initialization of Classes and Interfaces (12.4)](https://docs.oracle.com/javase/specs/jls/se21/html/jls-12.html#jls-12.4)
- [Java SE 21 API - CountDownLatch](https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/util/concurrent/CountDownLatch.html)

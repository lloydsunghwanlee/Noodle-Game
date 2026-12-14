# 면발 끊지 마! (Don't Break the Noodle!)

라면 면발을 젓가락으로 천천히 당겨, 끊어지지 않게 최대한 길게 뽑아내는 기록 경쟁형 모바일 미니게임입니다.
Three.js(WebGL) 기반의 모바일 웹앱(PWA)이며, 설치 없이 브라우저에서 바로 플레이하거나 홈 화면에 앱처럼 설치할 수 있습니다.

## 바로 플레이하기
- **claude.ai 링크**: 스레드에 전달된 Artifact 링크를 스마트폰에서 열면 바로 플레이할 수 있습니다.
- **단일 파일**: `dist/noodle-game.html` 하나만으로도 동작합니다(three.js 포함, 서버 불필요). 단, 글꼴은 첫 실행 시 Google Fonts에서 받아옵니다.

## 홈 화면 설치(PWA)로 배포하기
PWA 설치와 오프라인 플레이는 HTTPS 호스팅이 필요합니다. 이 폴더 전체(`dist/`, `node_modules/` 제외해도 됨)를 그대로 올리면 됩니다.

1. **GitHub Pages**: 저장소에 폴더 내용을 올리고 Settings → Pages에서 배포
2. **Netlify Drop**: https://app.netlify.com/drop 에 폴더를 끌어다 놓기
3. 스마트폰에서 주소 열기
   - iPhone(Safari): 공유 버튼 → **홈 화면에 추가**
   - Android(Chrome): 메뉴 → **앱 설치** 또는 **홈 화면에 추가**

한 번 접속하면 서비스 워커(`sw.js`)가 모든 파일을 저장해 이후 인터넷 없이도 플레이와 기록 저장이 됩니다.

### 로컬에서 실행
```bash
cd noodle-game
python3 -m http.server 8080     # 또는 npx serve .
# 같은 Wi-Fi의 휴대폰에서 http://<PC의 IP>:8080 접속
```

### 단일 파일 다시 빌드
```bash
node build.mjs     # dist/noodle-game.html, dist/artifact.html 생성
```

## 네이티브 앱(Android APK / iOS)으로 만들기
이 프로젝트는 그대로 [Capacitor](https://capacitorjs.com)로 감쌀 수 있습니다.
```bash
npm i @capacitor/core @capacitor/cli @capacitor/android @capacitor/ios
npx cap init "면발 끊지 마" com.example.noodle --web-dir www
mkdir www && cp -r index.html manifest.webmanifest sw.js css js vendor icons www/
npx cap add android && npx cap open android   # Android Studio에서 Build → Build APK
npx cap add ios && npx cap open ios           # macOS + Xcode에서 실행/배포
```
네이티브로 감싸면 iOS에서도 `@capacitor/haptics` 플러그인으로 진동을 완전히 지원할 수 있습니다(`js/fx.js`의 `Haptics.pulse`만 교체).

## 폴더 구조
| 경로 | 내용 |
|---|---|
| `index.html` | 화면별 UI 컴포넌트(HTML) |
| `css/style.css` | 색상·타이포그래피·버튼·카드 스타일 |
| `js/config.js` | **난이도·밸런스 설정값(여기만 고치면 조정 가능)** |
| `js/ramen.js` | 라면 5종의 이름·별·국물/면/그릇 색상·토핑 |
| `js/models.js` | 그릇, 국물, 그릇 속 면, 토핑, 젓가락, 김 3D 모델(코드로 생성) |
| `js/noodle.js` | 실시간으로 길어지고 떨리는 면발 메시, 끊김(로프 시뮬레이션), 국물 튐 |
| `js/stage.js` | 렌더러·조명·그림자·카메라 자동 구도, 카드용 3D 썸네일 |
| `js/game.js` | 드래그 입력, 길이 계산, 긴장도, 제한 시간, 종료 판정 |
| `js/fx.js` | 효과음(Web Audio 합성), 진동, 최고 기록 저장(localStorage) |
| `js/main.js` | 화면 흐름(온보딩 → 닉네임 → 선택 → 플레이 → 결과, 전체 랭킹), 백그라운드 처리 |
| `js/online.js` | 익명 로그인, 닉네임 등록·변경, 기록 등록, 랭킹 조회 (Firebase REST API) |
| `js/firebase-config.js` | **온라인 랭킹 서버 연결 정보** (Firebase 웹 앱 설정값) |
| `firestore.rules` | **데이터베이스 보안 규칙** (권한·닉네임·기록 검증) |
| `firebase.json`, `tests/` | 로컬 에뮬레이터 설정, 자동 테스트 |
| `sw.js`, `manifest.webmanifest`, `icons/` | PWA(오프라인·설치) |
| `vendor/three.min.js` | Three.js r160 (MIT) |

3D 에셋은 외부 모델 파일 없이 모두 코드로 절차적으로 생성됩니다. 모양·색을 바꾸려면 `js/models.js`, `js/ramen.js`를 수정하세요.

## 게임 시스템 요약
- **길이**: 위쪽 드래그 거리 ÷ 화면 높이 × `cmPerScreen`(기본 8). 화면 크기와 무관하게 동일 조건. 아래로 움직이거나 손을 떼면 증가 없음. 손을 떼고 다시 아래에서 당겨도 길이 유지.
- **속도**: 터치 이동량과 프레임 시간으로 "화면 높이/초" 단위 속도를 측정(스무딩 적용).
- **긴장도(0~100, 비표시)**: 안전 속도 초과 시 증가, 이하일 때 감소. 0~29 안정 / 30~59 주의(미세 떨림·약한 진동) / 60~99 위험(빠른 떨림·강한 진동·떨림음) / 100 끊김.
- **라면별 차이**: 안전 속도·위험 누적·회복 속도에 더해 매운라면은 속도 변화(가속)에 민감, 짜장라면은 안전 속도가 시간에 따라 흔들려 일정 속도 유지가 어려움, 매운 볶음면은 가장 좁은 허용 범위, 가장 빠른 위험 누적, 가장 느린 회복, 가속에 가장 민감하고 가장 큰 떨림.
- **제한 시간**: 첫 위쪽 드래그 순간부터 30초. 플레이 화면 cm 숫자 아래에 mm:ss로 표시하고, 5초 이하이면 오렌지색으로 바뀜. 앱이 백그라운드로 가면 시간이 멈추고 돌아오면 이어서 진행.
- **프레임레이트 무관**: 긴장도는 1/120초 고정 간격으로 적분.

### 난이도 조정 예
`js/config.js`의 `difficulty.bulldak.safeSpeed`를 0.46 → 0.5로 올리면 매운 볶음면이 쉬워집니다(내부 id는 기존 기록 유지를 위해 `bulldak` 그대로). 참고로 기본값에서 일정한 속도로 당길 때의 시뮬레이션 결과는 다음과 같습니다(30초, 획 0.65화면 + 다시 잡는 시간 0.25초 반복).

| 라면 | 안전하게 끝까지 가능한 속도 | 대략의 기록 |
|---|---|---|
| 기본라면 | ~0.8 화면/초 | 약 130cm |
| 사골라면 | ~0.65 | 약 115cm |
| 매운라면 | ~0.55 | 약 105cm |
| 짜장라면 | ~0.5 | 약 100cm |
| 매운 볶음면 | ~0.4 | 약 80cm |

실제 손가락 플레이는 속도가 일정하지 않아서 기록이 이보다 낮게 나오는 편입니다.

## 알려진 제한
- iPhone Safari는 웹 진동 API를 지원하지 않습니다. iOS 18 이상에서는 시스템 햅틱을 보조로 시도하지만 기기에 따라 동작하지 않을 수 있으며, 진동이 없어도 면발 떨림과 떨림음으로 위험 상태를 알 수 있게 만들었습니다.
- claude.ai 링크로 플레이할 때는 홈 화면 설치와 오프라인 캐시가 동작하지 않습니다(위 호스팅 방법 사용). 기록 저장은 링크에서도 동작합니다.

## 온라인 랭킹 (닉네임 + 전체 랭킹)

### 화면 흐름
- **처음 실행**: 온보딩 3단계 → (시작하기 또는 건너뛰기) → **닉네임 설정** → 라면 선택 → 플레이 → 결과
- **두 번째 실행부터**: 라면 선택 → 플레이 → 결과 (닉네임이 없으면 닉네임 설정부터)
- 라면 선택 화면 우측 상단 **트로피** → 전체 랭킹 (라면별 TOP 10, 나의 순위, 닉네임 변경)

### 서버 구성 (Firebase, 무료 Spark 요금제로 충분)
GitHub Pages는 정적 호스팅이라 서버 코드를 둘 수 없어서, **Firebase 익명 인증 + Cloud Firestore**를 씁니다.
SDK 없이 REST API로 호출하므로 추가 라이브러리가 없습니다. 서버 쪽 검증은 모두 `firestore.rules`가 합니다.

| 컬렉션 | 문서 ID | 필드 | 누가 읽고 쓰나 |
|---|---|---|---|
| `users` | uid | `nickname`, `nicknameKey`(소문자), `createdAt`(가입), `lastPlayedAt`(마지막 플레이) | 본인만 |
| `nicknames` | 소문자 닉네임 | `uid` | 누구나 확인, 본인만 등록·반납 (중복 방지) |
| `sessions` | uid | `ramen`, `playId`, `startedAt`(서버 시각), `used` | 본인만 (기록 검증용) |
| `leaderboards/{라면}/entries` | uid | `uid`, `ramen`, `nickname`, `bestMm`(0.1cm 단위), `achievedAt`(서버 시각), `playId`, `durationMs` | 누구나 읽기, 본인만 쓰기 |

- 라면 id: `basic`(기본), `sagol`(사골), `spicy`(매운), `jjajang`(짜장), `bulldak`(매운 볶음면)
- 한 사용자는 라면마다 문서 1개뿐이라 중복 등록이 구조적으로 불가능합니다.
- 정렬: `bestMm` 내림차순, 같으면 `achievedAt`이 빠른 사람이 위. 내 순위 = (나보다 높은 기록 수) + (같은 기록 중 먼저 달성한 수) + 1.
- 단일 필드 쿼리만 사용하므로 **복합 색인을 따로 만들 필요가 없습니다.**

### 기록 등록과 부정행위 방지
1. 판을 시작하면 `sessions/{uid}`에 **서버 시각**(`startedAt`)과 이번 판 ID를 남깁니다. 1초 안에 다시 시작하면 거부됩니다.
2. 판이 끝나면 기록을 이 기기가 알고 있는 온라인 최고 기록과 비교해, 넘었을 때만 `entries/{uid}`와 세션 "사용됨" 표시를 **한 번에(원자적으로)** 씁니다.
3. 보안 규칙이 확인하는 것
   - 로그인한 본인 문서만 쓸 수 있음 (다른 사람 기록·닉네임 수정 불가, 삭제 불가)
   - 기존 최고 기록보다 높아야 함, 정수·양수, 허용된 필드만
   - 같은 라면의 **사용되지 않은 세션**과 판 ID가 일치해야 함 (한 판에 한 번만 제출)
   - 플레이 시간 ≤ 30.5초, 그리고 **서버가 잰 경과 시간 + 3초** 이하 (30초짜리 기록을 2초 만에 낼 수 없음)
   - 기록 ≤ `maxBurst + maxRate × 플레이 시간` — `js/config.js` 난이도로 시뮬레이션한 최적 플레이 최대치에 25% 이상 여유를 둔 상한 (30초 기준 기본 345cm, 사골 230cm, 매운 200cm, 짜장 165cm, 매운 볶음면 130cm)
   - 달성 날짜는 서버 시각만 허용, 닉네임은 내 프로필의 닉네임과 같아야 함
4. 한계: 브라우저 게임이라 플레이 자체를 서버가 재현하지는 못합니다. 위 상한 안에서 속도·시간을 그럴듯하게 꾸민 제출까지 완전히 막을 수는 없습니다. 더 강하게 하려면 Firebase **App Check**(reCAPTCHA Enterprise)를 켜거나, Blaze 요금제의 Cloud Functions로 입력 기록을 검증하는 방식이 다음 단계입니다.
5. **난이도(`js/config.js`)를 크게 바꾸면** `firestore.rules`의 `maxRate`/`maxBurst`도 함께 점검하세요.

### 닉네임 규칙
2~10글자, 한글·영문·숫자·밑줄(_)만, 앞뒤 공백 자동 제거, 대소문자 구분 없이 중복 불가, 금칙어 차단(목록은 `js/online.js`의 `BAD`와 `firestore.rules`의 `validName`에 같이 있음, 둘 다 고쳐야 함). 닉네임을 바꿔도 uid·기록·달성 날짜·순위는 그대로이고, 이전 닉네임은 반납되어 다른 사람이 쓸 수 있습니다.

### 기존 사용자 기록
- 이전 버전에서 저장된 개인 최고 기록(`localStorage`의 `noodle.best.v1`)은 **지우지 않고 그대로** 라면 선택·결과 화면에 표시됩니다.
- 이전 기록은 서버가 검증할 플레이 정보(서버 시각 세션)가 없어서 **온라인 랭킹에는 올리지 않습니다.** 닉네임 설정 화면에서 이 점을 안내하고, 온라인 랭킹은 닉네임 설정 후 새로 플레이한 기록부터 반영됩니다.
- 그래서 "최고 기록 갱신!"(결과 화면, 개인 기록 기준)과 온라인 등록(서버 기록 기준)은 서로 따로 판단합니다.

### 계정 유지·복구 범위
- 같은 기기의 같은 브라우저(또는 같은 홈 화면 앱)에서는 익명 계정의 갱신 토큰이 `localStorage`에 남아 닉네임·기록이 계속 유지됩니다.
- **브라우저 데이터 삭제, 시크릿 모드, 다른 브라우저, 기기 변경 시에는 자동 복구되지 않습니다.** 새 익명 계정이 만들어지고, 이전 계정의 기록과 닉네임은 서버에 남지만 이어서 쓸 수 없습니다. (iPhone에서는 Safari와 홈 화면 앱의 저장소가 서로 다릅니다.)
- 이 안내는 닉네임 설정 화면 하단에도 표시됩니다. 계정 이전이 필요해지면 Firebase 익명 계정을 Google/이메일 로그인에 "연결(link)"하는 기능을 추가하는 방식으로 확장할 수 있습니다.

### 데이터베이스 초기 설정 (처음 한 번)
1. https://console.firebase.google.com 에서 **프로젝트 추가** (이름 예: `noodle-game`, Google 애널리틱스는 꺼도 됨)
2. **빌드 → Authentication → 시작하기 → 로그인 방법 → 익명** 사용 설정 → 저장
3. **빌드 → Firestore Database → 데이터베이스 만들기** → 위치 `asia-northeast3 (서울)` → **프로덕션 모드**로 시작
4. Firestore **규칙** 탭에 `firestore.rules` 내용을 전부 붙여 넣고 **게시**
5. **프로젝트 설정(톱니바퀴) → 일반 → 내 앱 → 웹(</>)** 으로 앱 등록(호스팅 설정은 체크하지 않음) → 화면에 나오는 `firebaseConfig`의 `apiKey`, `projectId`를 `js/firebase-config.js`에 입력
6. `sw.js`의 `VERSION`을 올리고 main 브랜치에 push → GitHub Pages 자동 배포

### 환경변수와 보안 설정
- 서버 코드가 없으므로 **비밀 환경변수는 없습니다.** `apiKey`와 `projectId`는 공개용 식별값이라 저장소에 커밋해도 됩니다(데이터 보호는 보안 규칙이 담당).
- 권장(선택): Google Cloud 콘솔 → API 및 서비스 → 사용자 인증 정보 → 해당 API 키 → **애플리케이션 제한: HTTP 리퍼러** `https://lloydsunghwanlee.github.io/*` (로컬 테스트용 `http://localhost:*/*`), **API 제한**: Identity Toolkit API, Token Service API, Cloud Firestore API
- 권장(선택): Firebase **App Check** 사용 설정, 예산 알림 설정
- 무료 한도(Spark): 하루 읽기 5만, 쓰기 2만. 랭킹 화면 한 번에 약 12~15회 읽기, 한 판에 1~2회 쓰기입니다.
- 관리: Firebase 콘솔의 Firestore 데이터 탭에서 부적절한 닉네임이나 기록 문서를 직접 삭제할 수 있습니다(콘솔 관리자는 규칙의 제한을 받지 않음). 닉네임을 지울 때는 `users`, `nicknames`, 그 사용자의 `entries` 문서를 함께 정리하세요.

### 테스트 (Firebase 에뮬레이터, Java 필요)
```bash
npm i -D firebase-tools
npx firebase emulators:start --only auth,firestore --project demo-noodle   # 터미널 1
node tests/online.test.mjs        # 서버 규칙·흐름 18개 (터미널 2)
python3 -m http.server 5173       # 터미널 3
node tests/e2e.mjs                # 휴대폰 화면 2개 브라우저 교차 확인 (Playwright), 스크린샷: tests/shots/
```
게임 주소 뒤에 `?emu=1`을 붙이면(`localhost`에서만) 실제 서버 대신 에뮬레이터에 연결됩니다.

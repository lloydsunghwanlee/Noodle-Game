/*
 * 온라인 랭킹 서버(Firebase) 연결 정보
 * ------------------------------------------------------------
 * Firebase 콘솔 > 프로젝트 설정 > 일반 > 내 앱(웹 앱)에 나오는 값을 그대로 넣어 주세요.
 * 이 값들은 웹 앱에 공개되는 "식별용" 값이라 비밀번호가 아닙니다.
 * 실제 보안은 firestore.rules(데이터베이스 보안 규칙)가 담당합니다.
 *
 * 값이 비어 있으면 온라인 기능은 꺼지고, 게임은 기존처럼 오프라인으로만 동작합니다.
 * 설정 방법은 README.md 의 "온라인 랭킹 설정" 항목을 참고하세요.
 */
window.NG = window.NG || {};

NG.FIREBASE = {
  apiKey: 'AIzaSyCvXfoVJTGfV7jxGyXaXZ8-m8_SWnzY4rU',
  projectId: 'gamekramen',
};

/*
 * 보상형 광고 설정
 * ------------------------------------------------------------
 * 지금은 광고 서비스가 연결되어 있지 않습니다(provider: '').
 * 이 상태에서는 '광고 보고 50코인 받기' 버튼이 "준비 중"으로 표시되고, 가짜 광고는 재생하지 않습니다.
 *
 * 연결 방법은 README.md 의 "보상형 광고 연결" 항목을 참고하세요. 요약:
 *   1) Google AdSense 가입 → H5 게임 광고(Ad Placement API) 사용 승인
 *   2) 아래 provider 를 'h5' 로, client 에 'ca-pub-XXXXXXXXXXXXXXXX' 입력
 *   3) Firebase 콘솔 > Firestore > config 컬렉션 > economy 문서에 adsEnabled: true (boolean) 추가
 *      (이 값이 없으면 서버 규칙이 광고 코인 지급을 거부합니다)
 */
window.NG = window.NG || {};

NG.ADS = {
  provider: '',            // '' = 연결 안 됨, 'h5' = Google H5 게임 광고(AdSense Ad Placement API)
  h5: {
    client: '',            // AdSense 게시자 ID, 예: 'ca-pub-1234567890123456'
    testMode: true,        // 승인 전 테스트: 실제 광고 대신 Google 테스트 광고 (수익 없음)
  },
};

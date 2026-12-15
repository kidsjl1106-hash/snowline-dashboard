/**
 * PlayMD → Google Sheets 자동 동기화
 *
 * PlayMD "매출목표대비실적"(xsta5602q) 화면의 팀별 데이터를 매일 가져와
 * 대시보드가 읽는 "○팀목표DB" 시트에 같은 모양으로 기록합니다.
 *
 * 이 파일은 Code.gs와 같은 Apps Script 프로젝트에 새 파일로 추가합니다.
 * (CONFIG.spreadsheetId 를 Code.gs와 공유합니다.)
 *
 * Script Properties (프로젝트 설정 > 스크립트 속성)에 직접 입력:
 *   PLAYMD_MEMBER_ID        회원사 아이디
 *   PLAYMD_MEMBER_PASSWORD  회원사 패스워드
 *   PLAYMD_USER_ID          사용자 아이디
 *   PLAYMD_USER_PASSWORD    사용자 패스워드
 *   PLAYMD_SYNC_MODE        "test"(기본) 또는 "live"
 *
 * test 모드: "PlayMD_테스트" 시트에만 기록 (기존 팀 시트는 건드리지 않음)
 * live 모드: 각 팀 시트의 2~10행, A~Q열 값을 덮어씀 (1행 머리글은 유지)
 *
 * 사용 순서:
 *   1) playMdSyncNow() 실행 → PlayMD_테스트 시트 확인
 *   2) playMdCompareWithSheets() 실행 → 기존 팀 시트와 차이 확인
 *   3) PLAYMD_SYNC_MODE 를 live 로 바꾸고 playMdInstallDailyTrigger() 실행
 */

const PLAYMD = {
  baseUrl: "https://playmd.xmd.co.kr",
  timeZone: "Asia/Seoul",
  triggerHour: 7,
  testSheet: "PlayMD_테스트",
  logSheet: "PlayMD_동기화로그",
  teams: [
    { code: "05", name: "영업1팀", sheets: ["영업1팀목표DB"] },
    { code: "01", name: "영업2팀", sheets: ["영업2팀목표DB"] },
    { code: "02", name: "영업3팀", sheets: ["영업3팀목표DB"] },
    { code: "03", name: "해외영업팀", sheets: ["해외영업팀목표DB"] },
    { code: "06", name: "직영점", sheets: ["직영점매출목표DB", "직영점DB", "직영점 DB"] },
  ],
  // PlayMD 응답 필드 → 시트 열 순서 (C~Q): 1~6월, 상반기, 7~12월, 하반기, 합계
  valueFields: [
    "D1_SALPR", "D2_SALPR", "D3_SALPR", "D4_SALPR", "D5_SALPR", "D6_SALPR", "DIV1_SALPR",
    "D7_SALPR", "D8_SALPR", "D9_SALPR", "D10_SALPR", "D11_SALPR", "D12_SALPR", "DIV2_SALPR",
    "DSUM_SALPR",
  ],
  header: ["#", "구분", "1월", "2월", "3월", "4월", "5월", "6월", "상반기",
    "7월", "8월", "9월", "10월", "11월", "12월", "하반기", "합계"],

  // 복종별소진율현황(xsta5180q) — 상품별, 본사창고, 브랜드 CR·SN, 미사용상품 제외
  // 조회기간: 매 실행마다 최근 2년 (실행일 기준 2년 전 다음 날 ~ 실행일, 한국시간)
  // PlayMD에서 엑셀로 내려받은 모양(A~AQ, 43열) 그대로 "제품회전율" 시트에 붙여넣음
  //   test 모드: "PlayMD_복종별소진율_테스트" 시트 / live 모드: "제품회전율" 시트
  // 대시보드 재고트리거 기준의 "조회기간 일수" 칸 (live 모드에서 복종별소진율 조회 일수로 갱신)
  periodDaysCell: { sheet: "통합대시보드", labelCell: "O7", label: "조회기간 일수", valueCell: "P7" },

  sellThrough: {
    liveSheet: "제품회전율",
    testSheet: "PlayMD_복종별소진율_테스트",
    warehouse: "01",
    brands: ["CR", "SN"],
    brandLabel: "브랜드:[CR:크레이지(온라인용품), SN:SNOWLINE]",
    excludeUnused: true,
    // 엑셀 1행(그룹 머리글)과 2행(열 머리글)
    headerTop: ["⇅", "복종명", "상품코드", "상품명", "TAG가", "현재가", "원가",
      "입고", "", "", "", "기간입고", "", "", "기간판매", "", "", "", "", "", "",
      "기간소진율", "", "", "", "누계판매", "", "", "", "", "", "",
      "누계소진율", "", "", "", "재고", "", "", "", "", "", ""],
    headerSub: ["", "", "", "", "", "", "",
      "수량", "입고가금액", "현재가금액", "TAG가금액",
      "수량", "입고가금액", "TAG가금액",
      "수량", "금액", "TAG가금액", "실판매금액", "마일리지", "에누리", "원가금액",
      "수량(%)", "입고가금액(%)", "현재가금액(%)", "TAG가금액(%)",
      "수량", "금액", "TAG가금액", "실판매금액", "마일리지", "에누리", "원가금액",
      "수량(%)", "입고가금액(%)", "현재가금액(%)", "TAG가금액(%)",
      "창고", "창고금액", "매장", "매장금액", "총재고", "총재고금액", "총재고원가"],
    // 각 열 값: 응답 필드명 또는 (row, n, index) => 값. n(필드)는 숫자로 변환한 값
    columns: [
      (r, n, i) => i + 1, "CSUBSUBNM", "GODCD", "GODCDNM", "PMSTTAGPR", "PMSTCURPR", "WONPR",
      "INPQT", "INPAMT", "INPSALAMT", "INPTAGAMT",
      "WINPQT", "WINPAMT", (r, n) => n("PMSTTAGPR") * n("WINPQT"),
      "WSALQT", "WSALAMT", (r, n) => n("PMSTTAGPR") * n("WSALQT"), "PSILSALPR", "PASALMIL", "PASALPCSA",
      (r, n) => Math.round(n("WONPR") * n("WSALQT")),
      "WQT_RATE", "WAMT_RATE", "WSAMT_RATE", "WTAMT_RATE",
      "TSALQT", "TSALAMT", (r, n) => n("PMSTTAGPR") * n("TSALQT"), "SILSALPR", "ASALMIL", "ASALPCSA",
      (r, n) => Math.round(n("WONPR") * n("TSALQT")),
      "TQT_RATE", "TAMT_RATE", "TSAMT_RATE", "TTAMT_RATE",
      "STKWQT", (r, n) => n("STKWQT") * n("PMSTCURPR"),
      "STKAQT", (r, n) => n("STKAQT") * n("PMSTCURPR"),
      "STKTQT", (r, n) => n("STKTQT") * n("PMSTCURPR"),
      (r, n) => Math.round(n("STKTQT") * n("WONPR")),
    ],
    textFields: ["CSUBSUBNM", "GODCD", "GODCDNM"],
  },
};

/** 매일 오전 7시~8시(한국시간) 트리거에서 실행되는 함수 */
function playMdDailySync() {
  playMdSyncNow();
}

/** 지금 바로 동기화 */
function playMdSyncNow() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30 * 1000)) throw new Error("다른 동기화가 실행 중입니다.");

  const startedAt = new Date();
  const mode = getPlayMdMode_();
  const year = Number(Utilities.formatDate(startedAt, PLAYMD.timeZone, "yyyy"));
  const results = [];

  try {
    const session = playMdLogin_();
    const spreadsheet = SpreadsheetApp.openById(CONFIG.spreadsheetId);
    const fetched = [];

    PLAYMD.teams.forEach((team) => {
      try {
        const rows = playMdFetchTeam_(session, year, team.code);
        if (!rows.length) throw new Error("PlayMD 응답에 데이터가 없습니다.");
        fetched.push({ team, matrix: toPlayMdMatrix_(rows) });
        results.push({ team: team.name, ok: true, rows: rows.length });
      } catch (error) {
        results.push({ team: team.name, ok: false, error: error.message });
      }
    });

    if (mode === "live") {
      fetched.forEach(({ team, matrix }) => writeTeamSheet_(spreadsheet, team, matrix, results));
      clearSalesSummaryCache_();
    } else {
      writeTestSheet_(spreadsheet, fetched, year, startedAt);
    }

    try {
      const sell = syncSellThrough_(session, spreadsheet, startedAt);
      results.push({ team: "복종별소진율", ok: true, rows: sell.rows, periodDays: sell.periodDays });
    } catch (error) {
      results.push({ team: "복종별소진율", ok: false, error: error.message });
    }
  } catch (error) {
    results.push({ team: "(전체)", ok: false, error: error.message });
  } finally {
    writePlayMdLog_(startedAt, mode, year, results);
    lock.releaseLock();
  }

  const failed = results.filter((r) => !r.ok);
  if (failed.length) {
    throw new Error("PlayMD 동기화 일부 실패: " + failed.map((r) => `${r.team}: ${r.error}`).join(" / "));
  }
  return results;
}

/** 매일 오전 7~8시 트리거 설치 (기존 동기화 트리거는 지우고 다시 만듦) */
function playMdInstallDailyTrigger() {
  playMdRemoveTriggers();
  ScriptApp.newTrigger("playMdDailySync")
    .timeBased()
    .everyDays(1)
    .atHour(PLAYMD.triggerHour)
    .inTimezone(PLAYMD.timeZone)
    .create();
  return `매일 ${PLAYMD.triggerHour}시(${PLAYMD.timeZone}) 트리거를 설치했습니다.`;
}

/** 동기화 트리거 제거 */
function playMdRemoveTriggers() {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === "playMdDailySync")
    .forEach((t) => ScriptApp.deleteTrigger(t));
}

/** PlayMD 값과 현재 팀 시트의 매출목표·매출실적(3~4행)을 비교해 로그로 출력 */
function playMdCompareWithSheets() {
  const year = Number(Utilities.formatDate(new Date(), PLAYMD.timeZone, "yyyy"));
  const session = playMdLogin_();
  const spreadsheet = SpreadsheetApp.openById(CONFIG.spreadsheetId);
  const report = [];

  PLAYMD.teams.forEach((team) => {
    const sheet = findPlayMdSheet_(spreadsheet, team.sheets);
    if (!sheet) {
      report.push(`${team.name}: 시트 없음`);
      return;
    }
    const matrix = toPlayMdMatrix_(playMdFetchTeam_(session, year, team.code));
    const current = sheet.getRange(3, 1, 2, 17).getValues();
    [0, 1].forEach((i) => {
      const label = ["매출목표", "매출실적"][i];
      const fresh = matrix[i + 1]; // matrix[0]=전년도실적, [1]=매출목표, [2]=매출실적
      const diffs = [];
      for (let c = 2; c < 17; c += 1) {
        const a = Number(current[i][c]) || 0;
        const b = Number(fresh[c]) || 0;
        if (Math.round(a) !== Math.round(b)) diffs.push(`${PLAYMD.header[c]} 시트 ${a} → PlayMD ${b}`);
      }
      report.push(`${team.name} ${label}: ${diffs.length ? diffs.join(", ") : "일치"}`);
    });
  });

  Logger.log(report.join("\n"));
  return report;
}

/* ───────────── 내부 함수 ───────────── */

function getPlayMdMode_() {
  const mode = PropertiesService.getScriptProperties().getProperty("PLAYMD_SYNC_MODE");
  return String(mode || "test").trim().toLowerCase() === "live" ? "live" : "test";
}

function getPlayMdCredentials_() {
  const props = PropertiesService.getScriptProperties();
  const creds = {
    CMEMCD: props.getProperty("PLAYMD_MEMBER_ID"),
    CMEMPWD: props.getProperty("PLAYMD_MEMBER_PASSWORD"),
    CUSRID: props.getProperty("PLAYMD_USER_ID"),
    CUSRPWD: props.getProperty("PLAYMD_USER_PASSWORD"),
  };
  const missing = Object.keys(creds).filter((k) => !creds[k]);
  if (missing.length) {
    throw new Error("Script Properties에 PlayMD 계정 정보(PLAYMD_MEMBER_ID 등)를 먼저 입력하세요.");
  }
  return creds;
}

/** 로그인 → 세션 쿠키 + Xmd-Session 값 확보 */
function playMdLogin_() {
  const jar = {};

  // 1) 로그인 페이지에서 초기 쿠키 받기
  const loginPage = UrlFetchApp.fetch(PLAYMD.baseUrl + "/member/login", {
    muteHttpExceptions: true,
    followRedirects: false,
  });
  storeCookies_(jar, loginPage);

  // 2) 로그인
  const loginRes = UrlFetchApp.fetch(PLAYMD.baseUrl + "/api/member/do_login", {
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify(getPlayMdCredentials_()),
    headers: { Cookie: cookieHeader_(jar), Accept: "application/json, text/plain, */*" },
    muteHttpExceptions: true,
    followRedirects: false,
  });
  storeCookies_(jar, loginRes);
  if (loginRes.getResponseCode() !== 200) {
    throw new Error(`PlayMD 로그인 실패 (HTTP ${loginRes.getResponseCode()}): ${readPlayMdError_(loginRes)}`);
  }

  let serviceUrl = "/";
  try {
    const data = JSON.parse(loginRes.getContentText());
    if (typeof data.SERVICE_URL === "string" && data.SERVICE_URL) serviceUrl = data.SERVICE_URL;
  } catch (e) {
    // 응답이 JSON이 아니면 기본 경로 사용
  }

  // 3) 메인 페이지에서 window.xmdSession 값 읽기
  const mainUrl = /^https?:\/\//.test(serviceUrl) ? serviceUrl : PLAYMD.baseUrl + serviceUrl;
  const mainRes = UrlFetchApp.fetch(mainUrl, {
    headers: { Cookie: cookieHeader_(jar) },
    muteHttpExceptions: true,
    followRedirects: false,
  });
  storeCookies_(jar, mainRes);
  const match = mainRes.getContentText().match(/window\.xmdSession\s*=\s*['"]([^'"]+)['"]/);
  if (!match) throw new Error("로그인 후 세션 값을 찾지 못했습니다. PlayMD 화면 구조가 바뀌었을 수 있습니다.");

  return { jar, xmdSession: match[1] };
}

function playMdFetchTeam_(session, year, teamCode) {
  return playMdPost_(session, "/api/xsta/xsta5602q_s01", {
    I_YEAR: year,
    I_TEAM: teamCode,
    I_CSTCD: "",
    I_AGTCD: "",
    WHERE_DESC: {},
    AGT_DESC: {},
  });
}

/** 복종별소진율현황(상품별) 조회 → 전용 시트에 전체 덮어쓰기. 기록한 행 수 반환 */
function syncSellThrough_(session, spreadsheet, startedAt) {
  const cfg = PLAYMD.sellThrough;
  // 최근 2년: 실행일(한국시간) 기준 2년 전 다음 날 ~ 실행일. 예) 2026-12-15 실행 → 20241216 ~ 20261215
  const toDate = Utilities.formatDate(startedAt, PLAYMD.timeZone, "yyyyMMdd");
  const fromDate = twoYearsBefore_(toDate);
  const productBlockItem = { BR: cfg.brands.slice(), GB: [], SE: [], SS: [], ST: [], YY: [] };

  const rows = playMdPost_(session, "/api/xsta/xsta5180q_s01", {
    I_FDATE: fromDate,
    I_TDATE: toDate,
    WHERE_DESC: {
      groupCodeIncludeList: { BR: "0", GB: "0", SE: "0", SS: "0", ST: "0", YY: "0" },
      groupCodeList: [],
      groupValue: "",
      productBlockItem,
      productList: [],
      returnText: cfg.brandLabel,
    },
    AGT_DESC: {},
    I_WCD: cfg.warehouse,
    I_PLAN: "",
    I_USERCST: "",
    I_GODUSE: cfg.excludeUnused ? "Y" : "",
  });
  if (!rows.length) throw new Error("PlayMD 응답에 데이터가 없습니다.");

  // PlayMD 엑셀과 같은 순서: 복종명 → 상품코드
  const sorted = rows.slice().sort((a, b) =>
    compareText_(a.CSUBSUBNM, b.CSUBSUBNM) || compareText_(a.GODCD, b.GODCD)
  );

  const text = new Set(cfg.textFields);
  const width = cfg.headerSub.length;
  const products = sorted.map((row) => {
    const n = (field) => {
      const v = Number(row[field]);
      return Number.isFinite(v) ? v : 0;
    };
    return cfg.columns.map((col) => {
      if (typeof col === "function") return col(row, n, 0);
      const raw = row[col];
      if (text.has(col)) return raw == null ? "" : String(raw);
      const v = Number(raw);
      return Number.isFinite(v) ? v : raw || "";
    });
  });
  const body = withSellThroughTotals_(products, width);

  const live = getPlayMdMode_() === "live";
  const sheetName = live ? cfg.liveSheet : cfg.testSheet;
  const sheet = spreadsheet.getSheetByName(sheetName) || (live ? null : spreadsheet.insertSheet(sheetName));
  if (!sheet) throw new Error(`${sheetName} 시트를 찾을 수 없습니다.`);

  // 엑셀 붙여넣기와 같게: 1~2행 머리글, 3행부터 데이터. A~AQ 밖의 열은 건드리지 않음
  const oldRows = Math.max(sheet.getLastRow() - 2, 0);
  if (oldRows > 0) sheet.getRange(3, 1, oldRows, width).clearContent();
  sheet.getRange(1, 1, 2, width).setValues([cfg.headerTop, cfg.headerSub]);
  // 상품코드·상품명이 숫자/날짜로 바뀌지 않도록 텍스트 서식 지정
  cfg.columns.forEach((col, i) => {
    if (typeof col === "string" && text.has(col)) sheet.getRange(3, i + 1, body.length, 1).setNumberFormat("@");
  });
  sheet.getRange(3, 1, body.length, width).setValues(body);
  const periodDays = daysInclusive_(fromDate, toDate);
  if (live) {
    writePeriodDays_(spreadsheet, periodDays);
    clearInventoryCache_();
  }
  return { rows: products.length, periodDays };
}

/**
 * 대시보드의 연간 회전율(기간판매 ÷ 총재고 × 365 ÷ 조회기간 일수)이 맞도록
 * "통합대시보드" P7(조회기간 일수)에 실제 조회 일수를 기록. O7 라벨이 다르면 건드리지 않음.
 */
function writePeriodDays_(spreadsheet, days) {
  const cfg = PLAYMD.periodDaysCell;
  const sheet = spreadsheet.getSheetByName(cfg.sheet);
  if (!sheet) throw new Error(`${cfg.sheet} 시트를 찾을 수 없어 조회기간 일수를 기록하지 못했습니다.`);
  const label = String(sheet.getRange(cfg.labelCell).getDisplayValue()).replace(/\s+/g, "");
  if (label !== cfg.label.replace(/\s+/g, "")) {
    throw new Error(`${cfg.sheet}!${cfg.labelCell} 라벨이 "${cfg.label}"가 아니라 조회기간 일수를 기록하지 않았습니다.`);
  }
  sheet.getRange(cfg.valueCell).setValue(days);
}

/** "yyyyMMdd" 두 날짜 사이 일수(양 끝 포함) */
function daysInclusive_(from, to) {
  const toUtc = (s) => Date.UTC(Number(s.slice(0, 4)), Number(s.slice(4, 6)) - 1, Number(s.slice(6, 8)));
  return Math.round((toUtc(to) - toUtc(from)) / 86400000) + 1;
}

/**
 * 엑셀 내보내기처럼 복종마다 소계 행, 마지막에 "합계 >>>" 행을 붙임.
 * 순번(A열)은 소계 행까지 이어서 매기고, 합계 행은 비워 둠.
 */
function withSellThroughTotals_(products, width) {
  const RATE_COLS = [21, 22, 23, 24, 32, 33, 34, 35];
  const PRICE_COLS = [4, 5, 6];
  const isSum = (c) => c >= 7 && !RATE_COLS.includes(c);
  const pct = (a, b) => (b ? (a / b) * 100 : 0);

  const sumRows = (list) => {
    const out = Array(width).fill("");
    for (let c = 0; c < width; c += 1) {
      if (isSum(c)) out[c] = list.reduce((s, r) => s + (Number(r[c]) || 0), 0);
    }
    // 기간소진율: 기간판매 수량·금액 ÷ 입고 수량·입고가·현재가·TAG가금액
    out[21] = pct(out[14], out[7]);
    out[22] = pct(out[15], out[8]);
    out[23] = pct(out[15], out[9]);
    out[24] = pct(out[15], out[10]);
    // 누계소진율: 누계판매 수량·금액 ÷ 같은 입고 값
    out[32] = pct(out[25], out[7]);
    out[33] = pct(out[26], out[8]);
    out[34] = pct(out[26], out[9]);
    out[35] = pct(out[26], out[10]);
    PRICE_COLS.forEach((c) => { out[c] = ""; });
    return out;
  };

  const body = [];
  let seq = 0;
  let group = [];
  const flush = () => {
    if (!group.length) return;
    const subtotal = sumRows(group);
    seq += 1;
    subtotal[0] = seq;
    body.push(subtotal);
    group = [];
  };

  products.forEach((row, i) => {
    if (group.length && group[0][1] !== row[1]) flush();
    seq += 1;
    row[0] = seq;
    body.push(row);
    group.push(row);
    if (i === products.length - 1) flush();
  });

  const total = sumRows(products);
  total[0] = "";
  total[1] = "합계 >>>";
  body.push(total);
  return body;
}

/** "yyyyMMdd" → 2년 전 다음 날 "yyyyMMdd" */
function twoYearsBefore_(yyyymmdd) {
  const y = Number(yyyymmdd.slice(0, 4));
  const m = Number(yyyymmdd.slice(4, 6));
  const d = Number(yyyymmdd.slice(6, 8));
  const from = new Date(Date.UTC(y - 2, m - 1, d + 1));
  const pad = (v) => String(v).padStart(2, "0");
  return `${from.getUTCFullYear()}${pad(from.getUTCMonth() + 1)}${pad(from.getUTCDate())}`;
}

function compareText_(a, b) {
  const x = String(a || "");
  const y = String(b || "");
  return x < y ? -1 : x > y ? 1 : 0;
}

function clearInventoryCache_() {
  try {
    CacheService.getScriptCache().remove("inventorySummary:v4"); // Code.gs inventorySummary_ 캐시 키와 같아야 함
  } catch (e) {
    // 캐시는 60초 후 자동 만료
  }
}

function playMdPost_(session, path, payload) {
  const res = UrlFetchApp.fetch(PLAYMD.baseUrl + path, {
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify(payload),
    headers: {
      Cookie: cookieHeader_(session.jar),
      "Xmd-Session": session.xmdSession,
      "XMD-LogRocket-SessionURL": "",
      Accept: "application/json, text/plain, */*",
      // PlayMD 서버가 Referer 헤더가 없으면 500 오류(Undefined index: HTTP_REFERER)를 낸다
      Referer: PLAYMD.baseUrl + "/",
    },
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) {
    throw new Error(`조회 실패 (HTTP ${res.getResponseCode()}): ${readPlayMdError_(res)}`);
  }
  const rows = JSON.parse(res.getContentText());
  if (!Array.isArray(rows)) throw new Error("예상과 다른 응답 형식입니다.");
  return rows;
}

/** PlayMD 행들을 시트 모양(9행 × 17열)으로 변환: A=순번, B=구분, C~Q=값 */
function toPlayMdMatrix_(rows) {
  return rows
    .slice()
    .sort((a, b) => Number(a.ORDERGB) - Number(b.ORDERGB))
    .map((row) => [
      Number(row.ORDERGB) || "",
      row.GUBN || "",
      ...PLAYMD.valueFields.map((field) => {
        const n = Number(row[field]);
        return Number.isFinite(n) ? n : row[field] || "";
      }),
    ]);
}

function writeTeamSheet_(spreadsheet, team, matrix, results) {
  const sheet = findPlayMdSheet_(spreadsheet, team.sheets);
  const result = results.find((r) => r.team === team.name);
  if (!sheet) {
    result.ok = false;
    result.error = `${team.sheets[0]} 시트를 찾을 수 없습니다.`;
    return;
  }
  // 1행(머리글)은 그대로 두고 2행부터 데이터 기록
  sheet.getRange(2, 1, matrix.length, 17).setValues(matrix);
  result.sheet = sheet.getName();
}

function writeTestSheet_(spreadsheet, fetched, year, startedAt) {
  const sheet = spreadsheet.getSheetByName(PLAYMD.testSheet) || spreadsheet.insertSheet(PLAYMD.testSheet);
  sheet.clearContents();
  const stamp = Utilities.formatDate(startedAt, PLAYMD.timeZone, "yyyy-MM-dd HH:mm:ss");
  const out = [[`PlayMD 매출목표대비실적 ${year}년 · ${stamp} 기준 (테스트 모드)`, ...Array(16).fill("")]];
  fetched.forEach(({ team, matrix }) => {
    out.push(Array(17).fill(""));
    out.push([`■ ${team.name} (팀코드 ${team.code}) → ${team.sheets[0]}`, ...Array(16).fill("")]);
    out.push(PLAYMD.header.slice());
    matrix.forEach((row) => out.push(row));
  });
  sheet.getRange(1, 1, out.length, 17).setValues(out);
}

function writePlayMdLog_(startedAt, mode, year, results) {
  try {
    const spreadsheet = SpreadsheetApp.openById(CONFIG.spreadsheetId);
    const sheet = spreadsheet.getSheetByName(PLAYMD.logSheet) || spreadsheet.insertSheet(PLAYMD.logSheet);
    if (sheet.getLastRow() === 0) sheet.appendRow(["실행시각", "모드", "연도", "결과", "상세"]);
    const failed = results.filter((r) => !r.ok);
    sheet.appendRow([
      Utilities.formatDate(startedAt, PLAYMD.timeZone, "yyyy-MM-dd HH:mm:ss"),
      mode,
      year,
      failed.length ? "실패 " + failed.length + "건" : "성공",
      results
        .map((r) => {
          if (!r.ok) return `${r.team} 실패: ${r.error}`;
          const extra = [r.rows ? `${r.rows}행` : "", r.periodDays ? `조회기간 ${r.periodDays}일` : ""].filter(Boolean).join(", ");
          return `${r.team} OK${extra ? ` (${extra})` : ""}`;
        })
        .join(" / "),
    ]);
  } catch (e) {
    console.error("동기화 로그 기록 실패: " + e.message);
  }
}

function clearSalesSummaryCache_() {
  try {
    CacheService.getScriptCache().remove("salesSummary:v4"); // Code.gs salesSummary_ 캐시 키와 같아야 함
  } catch (e) {
    // 캐시는 60초 후 자동 만료
  }
}

function findPlayMdSheet_(spreadsheet, names) {
  for (const name of names) {
    const sheet = spreadsheet.getSheetByName(name);
    if (sheet) return sheet;
  }
  return null;
}

function storeCookies_(jar, response) {
  const headers = response.getAllHeaders();
  let setCookie = headers["Set-Cookie"] || headers["set-cookie"] || [];
  if (!Array.isArray(setCookie)) setCookie = [setCookie];
  // PlayMD는 같은 이름으로 "domain=.xmd.co.kr" 실제 쿠키와 domain 없는 삭제용 쿠키(Max-Age=0)를 함께 보낸다.
  // 브라우저처럼 domain 없는 삭제용 쿠키는 무시하고, domain 쿠키의 삭제만 반영한다.
  setCookie.forEach((line) => {
    const parts = String(line).split(";");
    const pair = parts[0];
    const eq = pair.indexOf("=");
    if (eq <= 0) return;
    const name = pair.slice(0, eq).trim();
    const attrs = parts.slice(1).map((p) => p.trim().toLowerCase());
    const expired = attrs.some((a) => a === "max-age=0" || /^max-age=-/.test(a));
    const hasDomain = attrs.some((a) => a.indexOf("domain=") === 0);
    if (expired) {
      if (hasDomain) delete jar[name];
      return;
    }
    jar[name] = pair.slice(eq + 1).trim();
  });
}

function cookieHeader_(jar) {
  return Object.keys(jar).map((k) => `${k}=${jar[k]}`).join("; ");
}

function readPlayMdError_(response) {
  const text = response.getContentText() || "";
  try {
    const data = JSON.parse(text);
    return String(data.errorMessage || data.userMessage || text).replace(/<[^>]+>/g, " ").slice(0, 200);
  } catch (e) {
    return text.replace(/<[^>]+>/g, " ").slice(0, 200);
  }
}

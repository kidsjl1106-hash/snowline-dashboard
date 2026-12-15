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
  triggerHour: 8,
  testSheet: "PlayMD_테스트",
  logSheet: "PlayMD_동기화로그",
  teams: [
    { code: "05", name: "영업1팀", sheets: ["영업1팀목표DB"] },
    { code: "01", name: "영업2팀", sheets: ["영업2팀목표DB"] },
    { code: "02", name: "영업3팀", sheets: ["영업3팀목표DB"] },
    { code: "15", name: "영업4팀", sheets: ["영업4팀목표DB"] },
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
  // 조회기간: 전년도 1월 1일 ~ 실행일(한국시간). 테스트/라이브 모드와 상관없이 전용 시트에 기록.
  sellThrough: {
    sheet: "PlayMD_복종별소진율",
    warehouse: "01",
    brands: ["CR", "SN"],
    brandLabel: "브랜드:[CR:크레이지(온라인용품), SN:SNOWLINE]",
    excludeUnused: true,
    columns: [
      ["CSUBSUBCD", "복종코드"], ["CSUBSUBNM", "복종명"], ["GODCD", "상품코드"], ["GODCDNM", "상품명"],
      ["PMSTTAGPR", "TAG가"], ["PMSTCURPR", "현재가"], ["WONPR", "원가"], ["CCSTNM", "거래처"], ["SGREDT", "등록일"],
      ["INPQT", "입고_수량"], ["INPAMT", "입고_입고가금액"], ["INPSALAMT", "입고_현재가금액"], ["INPTAGAMT", "입고_TAG가금액"],
      ["WINPQT", "기간입고_수량"], ["WINPAMT", "기간입고_입고가금액"],
      ["WSALQT", "기간판매_수량"], ["WSALAMT", "기간판매_금액"], ["PSILSALPR", "기간판매_실판매금액"],
      ["PASALMIL", "기간판매_마일리지"], ["PASALPCSA", "기간판매_에누리"],
      ["WQT_RATE", "기간소진율_수량(%)"], ["WAMT_RATE", "기간소진율_입고가금액(%)"],
      ["WSAMT_RATE", "기간소진율_현재가금액(%)"], ["WTAMT_RATE", "기간소진율_TAG가금액(%)"],
      ["TSALQT", "누계판매_수량"], ["TSALAMT", "누계판매_금액"], ["SILSALPR", "누계판매_실판매금액"],
      ["ASALMIL", "누계판매_마일리지"], ["ASALPCSA", "누계판매_에누리"],
      ["TQT_RATE", "누계소진율_수량(%)"], ["TAMT_RATE", "누계소진율_입고가금액(%)"],
      ["TSAMT_RATE", "누계소진율_현재가금액(%)"], ["TTAMT_RATE", "누계소진율_TAG가금액(%)"],
      ["STKWQT", "재고_창고"], ["STKAQT", "재고_매장"], ["STKTQT", "재고_총재고"],
    ],
    textFields: ["CSUBSUBCD", "CSUBSUBNM", "GODCD", "GODCDNM", "CCSTNM", "SGREDT"],
  },
};

/** 매일 오전 8시(한국시간) 트리거에서 실행되는 함수 */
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
      const count = syncSellThrough_(session, spreadsheet, startedAt);
      results.push({ team: "복종별소진율", ok: true, rows: count });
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

/** 매일 오전 8시 트리거 설치 (기존 동기화 트리거는 지우고 다시 만듦) */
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
  const thisYear = Number(Utilities.formatDate(startedAt, PLAYMD.timeZone, "yyyy"));
  const fromDate = `${thisYear - 1}0101`;
  const toDate = Utilities.formatDate(startedAt, PLAYMD.timeZone, "yyyyMMdd");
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

  const text = new Set(cfg.textFields);
  const header = cfg.columns.map(([, label]) => label);
  const body = rows.map((row) =>
    cfg.columns.map(([field]) => {
      const raw = row[field];
      if (text.has(field)) return raw == null ? "" : String(raw);
      const n = Number(raw);
      return Number.isFinite(n) ? n : raw || "";
    })
  );

  const sheet = spreadsheet.getSheetByName(cfg.sheet) || spreadsheet.insertSheet(cfg.sheet);
  const stamp = Utilities.formatDate(startedAt, PLAYMD.timeZone, "yyyy-MM-dd HH:mm:ss");
  const info = [`PlayMD 복종별소진율현황 · 기간 ${fromDate}~${toDate} · 창고 ${cfg.warehouse} · ${cfg.brandLabel} · ${stamp} 기준`];
  sheet.clearContents();
  sheet.getRange(1, 1, 1, header.length).setValues([info.concat(Array(header.length - 1).fill(""))]);
  sheet.getRange(2, 1, 1, header.length).setValues([header]);
  // 상품코드·등록일 등이 숫자로 바뀌지 않도록 텍스트 열은 서식을 텍스트로 지정
  cfg.columns.forEach(([field], i) => {
    if (text.has(field)) sheet.getRange(3, i + 1, body.length, 1).setNumberFormat("@");
  });
  sheet.getRange(3, 1, body.length, header.length).setValues(body);
  return body.length;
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
    result.error = "대시보드 시트를 찾을 수 없습니다.";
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
      results.map((r) => (r.ok ? `${r.team} OK` : `${r.team} 실패: ${r.error}`)).join(" / "),
    ]);
  } catch (e) {
    console.error("동기화 로그 기록 실패: " + e.message);
  }
}

function clearSalesSummaryCache_() {
  try {
    CacheService.getScriptCache().remove("salesSummary:v2");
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
  setCookie.forEach((line) => {
    const pair = String(line).split(";")[0];
    const eq = pair.indexOf("=");
    if (eq > 0) jar[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim();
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

const SHEETS = {
  inventoryTurnover: "제품회전율",
};
const SHEET_FETCH_TIMEOUT_MS = 60000;
// 재고트리거 판정 기준: 구글시트 "통합대시보드" 탭 P3:P5, P7과 동일.
// 연간 회전율 = 기간판매 수량 ÷ 총재고 × 365 ÷ 조회기간 일수. 서버가 시트 값을 내려주면 그 값으로 대체된다.
const DEFAULT_INVENTORY_CRITERIA = { safe: 2, consider: 1.5, watch: 1, periodDays: 365 };
const INVENTORY_STATUS_LABELS = {
  안전: "안전",
  관심: "관심(행사기획)",
  위험: "위험(행사진행)",
  고려: "고려(행사고려)",
};
// 제품회전율 시트(2026-12 개편 양식) 열 위치, 0부터 시작. 1~2행 머리글, 3행부터 데이터.
const INVENTORY_COLUMNS = {
  code: 2, // C 상품코드
  name: 3, // D 상품명
  salePrice: 5, // F 현재가
  salesQuantity: 14, // O 기간판매 수량
  periodStock: 40, // AO 재고 총재고
  periodCostAmount: 42, // AQ 재고 총재고원가
};
const SALES_MONTH_COLUMNS = [2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14];
const TEAM_SHEETS = [
  { match: "영업1팀", name: "영업1팀", sheet: "영업1팀목표DB" },
  { match: "영업2팀", name: "영업2팀", sheet: "영업2팀목표DB" },
  { match: "영업3팀", name: "영업3팀", sheet: "영업3팀목표DB" },
  { match: "해외영업팀", name: "해외영업팀", sheet: "해외영업팀목표DB" },
  { match: "직영점", name: "직영점", sheets: ["직영점매출목표DB", "직영점DB", "직영점 DB"] },
];
const HTML_ENTITIES = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
const BUILD_INFO = {
  channel: "GitHub Upload",
  version: "2026.12.15c",
};

const state = {
  query: "",
  selectedMonth: new Date().getMonth() + 1,
  productSort: "amount-desc",
  modalSort: "amount-desc",
  activeInventoryStatus: "",
  teamDetails: {},
  inventory: [],
  teams: [],
  products: [],
  inventoryProducts: [],
  inventoryCriteria: { ...DEFAULT_INVENTORY_CRITERIA },
};
let dashboardStarted = false;

const els = {
  sheetStatus: document.querySelector("#sheet-status"),
  statusStrip: document.querySelector("#status-strip"),
  lastUpdated: document.querySelector("#last-updated"),
  buildVersion: document.querySelector("#build-version"),
  kpiGrid: document.querySelector("#kpi-grid"),
  teamBars: document.querySelector("#team-bars"),
  monthToggle: document.querySelector("#month-toggle"),
  monthlyAchievementBody: document.querySelector("#monthly-achievement-body"),
  monthlyAchievementTitle: document.querySelector("#monthly-achievement-title"),
  annualAchievementBody: document.querySelector("#annual-achievement-body"),
  inventoryGrid: document.querySelector("#inventory-grid"),
  topProductsBody: document.querySelector("#top-products-body"),
  salesBody: document.querySelector("#sales-body"),
  profitAnnualBody: document.querySelector("#profit-annual-body"),
  profitMonthlyBody: document.querySelector("#profit-monthly-body"),
  profitMonthlyTitle: document.querySelector("#profit-monthly-title"),
  productsBody: document.querySelector("#products-body"),
  inventoryRiskSummary: document.querySelector("#inventory-risk-summary"),
  inventoryRiskBody: document.querySelector("#inventory-risk-body"),
  reportSummaryGrid: document.querySelector("#report-summary-grid"),
  reportIssueBody: document.querySelector("#report-issue-body"),
  membersSummary: document.querySelector("#members-summary"),
  membersBody: document.querySelector("#members-body"),
  membersRefresh: document.querySelector("#members-refresh"),
  searchInput: document.querySelector("#search-input"),
  refreshButton: document.querySelector("#refresh-button"),
  inventoryModal: document.querySelector("#inventory-modal"),
  inventoryModalTitle: document.querySelector("#inventory-modal-title"),
  inventoryModalSubtitle: document.querySelector("#inventory-modal-subtitle"),
  inventoryModalBody: document.querySelector("#inventory-modal-body"),
  inventoryModalClose: document.querySelector("#inventory-modal-close"),
};

initBuildInfo();

function activateView(view, options = {}) {
  const targetButton = Array.from(document.querySelectorAll(".nav-tab")).find((tab) => tab.dataset.view === view);
  const targetPanel = Array.from(document.querySelectorAll(".content-view")).find((panel) => panel.dataset.panel === view);
  if (!targetButton || !targetPanel) return false;

  document.querySelectorAll(".nav-tab").forEach((tab) => tab.classList.remove("active"));
  document.querySelectorAll(".content-view").forEach((panel) => panel.classList.remove("active"));
  targetButton.classList.add("active");
  targetPanel.classList.add("active");
  if (view === "members") loadMembers();

  if (options.updateUrl) {
    const url = new URL(window.location.href);
    url.searchParams.set("view", view);
    window.history.replaceState({}, "", url);
  }

  return true;
}

function activateInitialView() {
  const params = new URLSearchParams(window.location.search);
  const view = params.get("view") || window.location.hash.replace(/^#/, "");
  if (view) activateView(view);
}

document.querySelectorAll(".nav-tab").forEach((button) => {
  button.addEventListener("click", () => {
    activateView(button.dataset.view, { updateUrl: true });
  });
});

els.searchInput.addEventListener("input", (event) => {
  state.query = event.target.value.trim().toLowerCase();
  render();
});

els.refreshButton.addEventListener("click", loadDashboard);
els.membersRefresh?.addEventListener("click", loadMembers);
els.monthToggle.addEventListener("click", (event) => {
  const button = event.target.closest("[data-month]");
  if (!button) return;
  state.selectedMonth = Number(button.dataset.month);
  state.teams = buildTeamsFromDetails(state.teamDetails);
  render();
});
els.inventoryModalClose.addEventListener("click", closeInventoryModal);
els.inventoryModal.addEventListener("click", (event) => {
  if (event.target === els.inventoryModal) closeInventoryModal();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeInventoryModal();
});
document.addEventListener("click", (event) => {
  const productSortButton = event.target.closest("[data-product-sort]");
  if (productSortButton) {
    state.productSort = productSortButton.dataset.productSort;
    syncSortButtons("[data-product-sort]", state.productSort);
    state.products = parseInventoryRanking(state.inventoryProducts);
    render();
    return;
  }

  const modalSortButton = event.target.closest("[data-modal-sort]");
  if (modalSortButton) {
    state.modalSort = modalSortButton.dataset.modalSort;
    syncSortButtons("[data-modal-sort]", state.modalSort);
    if (state.activeInventoryStatus) openInventoryModal(state.activeInventoryStatus);
    return;
  }

  const memberActionButton = event.target.closest("[data-member-action]");
  if (memberActionButton) {
    updateMemberStatus(memberActionButton.dataset.userId, memberActionButton.dataset.memberAction);
  }
});

if (window.SnowlineAuth?.required) {
  setStatus("idle", "로그인 후 구글시트 데이터를 불러옵니다.", "로그인 필요");
  window.addEventListener("snowline:authenticated", (event) => {
    startDashboard(event.detail);
  });
  const currentSession = window.SnowlineAuth.getSession?.();
  if (currentSession?.user) startDashboard(currentSession.user);
} else {
  setStatus("error", "로그인 모듈을 불러오지 못했습니다. auth.js 설정을 확인해주세요.", "인증 오류");
}

function startDashboard(user) {
  if (dashboardStarted) return;
  dashboardStarted = true;
  placeAuthUserBar();
  window.setTimeout(placeAuthUserBar, 500);
  setupAdminView(user);
  activateInitialView();
  loadDashboard();
}

function placeAuthUserBar() {
  const bar = document.querySelector("#auth-user-bar");
  const sidebar = document.querySelector(".sidebar");
  if (!bar || !sidebar || bar.parentElement === sidebar) return;
  sidebar.appendChild(bar);
}

function initBuildInfo() {
  if (!els.buildVersion) return;
  const channelLabel = window.location.pathname.includes("/test/") ? "테스트" : "운영";
  els.buildVersion.textContent = `${BUILD_INFO.channel} ${channelLabel} · ${BUILD_INFO.version}`;
}

async function loadDashboard() {
  setStatus("loading", "구글시트 데이터를 불러오는 중입니다.", "연결중");

  const errors = [];
  const [inventoryResult, teamDetailsResult] = await Promise.all([
    settle(fetchInventoryProducts),
    settle(() => fetchTeamDetails(null)),
  ]);

  if (inventoryResult.status === "fulfilled") {
    state.inventoryProducts = inventoryResult.value;
    state.inventory = parseInventory(state.inventoryProducts);
    state.products = parseInventoryRanking(state.inventoryProducts);
  } else {
    state.inventoryProducts = [];
    state.inventory = [];
    state.products = [];
    errors.push(`${SHEETS.inventoryTurnover}: ${formatLoadError(inventoryResult.reason)}`);
  }

  if (teamDetailsResult.status === "fulfilled") {
    state.teamDetails = teamDetailsResult.value;
    state.teams = buildTeamsFromDetails(teamDetailsResult.value);
    const teamErrors = teamDetailsResult.value?._errors || [];
    errors.push(...teamErrors.map((message) => `팀 목표: ${message}`));
  } else {
    state.teamDetails = {};
    state.teams = [];
    errors.push(`팀 목표: ${formatLoadError(teamDetailsResult.reason)}`);
  }

  const hasData = state.inventoryProducts.length || state.teams.length;
  if (hasAuthLoadError(errors) && window.SnowlineAuth?.invalidate) {
    window.SnowlineAuth.invalidate("관리자 승인이 완료된 뒤 다시 로그인해주세요. 이미 승인했다면 로그아웃 후 다시 로그인해주세요.");
    return;
  }

  if (errors.length) {
    console.error("Sheet load errors", errors);
    setStatus("error", buildLoadErrorMessage(errors, hasData), "오류");
  } else {
    setStatus("ready", `${new Date().toLocaleString("ko-KR")} 기준으로 갱신되었습니다.`, "연결됨");
  }
  render();
}

async function fetchInventoryProducts() {
  if (!window.SnowlineAuth?.request) {
    throw new Error("로그인 세션이 필요합니다.");
  }

  try {
    const result = await withTimeout(
      window.SnowlineAuth.request({ action: "inventorySummary" }),
      SHEET_FETCH_TIMEOUT_MS,
      "재고 요약 데이터 조회 응답이 지연되고 있습니다.",
    );
    // 서버가 구 양식 기준이면 빈 목록이 오므로, 이 경우 시트 원본을 직접 읽어 새 양식으로 계산한다.
    // 연간 환산 회전율(annualized)이 없는 구버전 서버 응답이면 시트 원본을 직접 읽어 계산한다.
    if (Array.isArray(result.products) && result.products.length && result.annualized) {
      state.inventoryCriteria = normalizeInventoryCriteria(result.criteria);
      return result.products.map((product) => ({ ...product, status: getTurnoverStatus(product.turnover) }));
    }
    throw new Error(result.error || "재고 요약 데이터가 비어 있습니다.");
  } catch (error) {
    console.warn("Inventory summary API failed, falling back to CSV sheet load.", error);
    state.inventoryCriteria = { ...DEFAULT_INVENTORY_CRITERIA };
    return parseInventoryProducts(await fetchSheet(SHEETS.inventoryTurnover));
  }
}

async function fetchSheet(sheetName) {
  if (!window.SnowlineAuth?.request) {
    throw new Error("로그인 세션이 필요합니다.");
  }
  const result = await withTimeout(
    window.SnowlineAuth.request({ action: "sheet", sheetName }),
    SHEET_FETCH_TIMEOUT_MS,
    `${sheetName} 조회 응답이 지연되고 있습니다.`,
  );
  if (!result.csv) throw new Error(`${sheetName} 데이터를 불러오지 못했습니다.`);
  return parseCsv(result.csv);
}

async function fetchDashboardSheets() {
  if (!window.SnowlineAuth?.request) {
    throw new Error("로그인 세션이 필요합니다.");
  }

  try {
    const sheetNames = [SHEETS.inventoryTurnover];
    const result = await withTimeout(
      window.SnowlineAuth.request({ action: "dashboard", sheetNames }),
      SHEET_FETCH_TIMEOUT_MS,
      "구글시트 통합 조회 응답이 지연되고 있습니다.",
    );
    return result.sheets || {};
  } catch (error) {
    console.warn("Dashboard batch load failed, falling back to individual sheet requests.", error);
    return null;
  }
}

function getDashboardSheetResult(dashboardSheets, sheetName) {
  if (!dashboardSheets) return settle(() => fetchSheet(sheetName));
  const sheet = dashboardSheets[sheetName];
  if (sheet?.csv) return { status: "fulfilled", value: parseCsv(sheet.csv) };
  return { status: "rejected", reason: new Error(sheet?.error || `${sheetName} 데이터를 불러오지 못했습니다.`) };
}

function getTeamSheetNames() {
  return [...new Set(TEAM_SHEETS.flatMap((team) => getTeamSheetCandidates(team)))];
}

function getTeamSheetCandidates(team) {
  return team.sheets || [team.sheet];
}

async function settle(task) {
  try {
    return { status: "fulfilled", value: await task() };
  } catch (error) {
    return { status: "rejected", reason: error };
  }
}

function withTimeout(promise, timeoutMs, message) {
  let timeoutId;
  const timeout = new Promise((_, reject) => {
    timeoutId = window.setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => window.clearTimeout(timeoutId));
}

function formatLoadError(error) {
  const message = error?.message || String(error || "알 수 없는 오류");
  if (/세션|승인|로그인/.test(message)) {
    return `${message} 관리자 승인 상태를 확인한 뒤 다시 로그인해주세요.`;
  }
  return message;
}

function buildLoadErrorMessage(errors, hasData) {
  const detail = errors.slice(0, 3).join(" / ");
  const suffix = errors.length > 3 ? ` 외 ${errors.length - 3}건` : "";
  if (errors.some((message) => /세션|승인|로그인/.test(message))) {
    return `로그인 세션 또는 회원 승인 상태를 확인해주세요. ${detail}${suffix}`;
  }
  return hasData
    ? `일부 구글시트를 불러오지 못했습니다. ${detail}${suffix}`
    : `구글시트 데이터를 불러오지 못했습니다. ${detail}${suffix}`;
}

function hasAuthLoadError(errors) {
  return errors.some((message) => /승인된 계정|관리자 승인|세션|로그인/.test(message));
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let value = "";
  let quoted = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const next = text[i + 1];

    if (char === '"' && quoted && next === '"') {
      value += '"';
      i += 1;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === "," && !quoted) {
      row.push(value);
      value = "";
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && next === "\n") i += 1;
      row.push(value);
      rows.push(row);
      row = [];
      value = "";
    } else {
      value += char;
    }
  }

  if (value || row.length) {
    row.push(value);
    rows.push(row);
  }

  return rows.map((cells) => cells.map((cell) => cell.trim()));
}

function parseInventory(products = []) {
  const counts = products.reduce((acc, product) => {
    acc[product.status] = (acc[product.status] || 0) + 1;
    acc["총재고품목수"] = (acc["총재고품목수"] || 0) + 1;
    return acc;
  }, {});

  return [
    { label: INVENTORY_STATUS_LABELS["안전"], value: counts["안전"] || 0 },
    { label: INVENTORY_STATUS_LABELS["관심"], value: counts["관심"] || 0 },
    { label: INVENTORY_STATUS_LABELS["위험"], value: counts["위험"] || 0 },
    { label: INVENTORY_STATUS_LABELS["고려"], value: counts["고려"] || 0 },
    { label: "총재고품목수", value: counts["총재고품목수"] || 0 },
  ];
}

// 팀 목표DB 양식: 1행 머리글, 2행 전년도실적, 3행 매출목표, 4행 매출실적, 5행 달성율,
// 6행 판매원가, 7행 판매이익, 8행 판매이익율, 9행 전년대비달성율, 10행 수금실적.
const TEAM_ROWS = { previous: 1, target: 2, actual: 3, cost: 5, profit: 6, collection: 9 };

function parseTeamDetail(rows) {
  const annualColumn = 16;
  const read = (rowKey, column) => toNumber(rows[TEAM_ROWS[rowKey]]?.[column]);
  const months = SALES_MONTH_COLUMNS.map((column, index) => {
    const target = read("target", column);
    const actual = read("actual", column);
    return {
      month: index + 1,
      target,
      actual,
      rate: target ? actual / target : 0,
      previous: read("previous", column),
      cost: read("cost", column),
      profit: read("profit", column),
      collection: read("collection", column),
    };
  });
  const annualTarget = read("target", annualColumn);
  const annualActual = read("actual", annualColumn);

  return {
    months,
    annualTarget,
    annualActual,
    annualRate: annualTarget ? annualActual / annualTarget : 0,
    annualPrevious: read("previous", annualColumn),
    annualCost: read("cost", annualColumn),
    annualProfit: read("profit", annualColumn),
    annualCollection: read("collection", annualColumn),
  };
}

async function fetchTeamDetails(dashboardSheets) {
  const summary = await fetchSalesSummary();
  if (summary) return summary;

  const results = dashboardSheets
    ? TEAM_SHEETS.map((team) => {
        const sheetName = getTeamSheetCandidates(team).find((candidate) => dashboardSheets[candidate]?.csv);
        if (sheetName) {
          return { status: "fulfilled", value: { rows: parseCsv(dashboardSheets[sheetName].csv), sheetName, updatedAt: new Date().toISOString() } };
        }
        const errors = getTeamSheetCandidates(team)
          .map((candidate) => dashboardSheets[candidate]?.error)
          .filter(Boolean)
          .join(" / ");
        return { status: "rejected", reason: new Error(errors || `${team.name} 데이터를 불러오지 못했습니다.`) };
      })
    : await Promise.allSettled(
        TEAM_SHEETS.map((team) => fetchFirstTeamSheet(team)),
      );
  const errors = [];
  const details = TEAM_SHEETS.reduce((details, team, index) => {
    if (results[index].status === "fulfilled") {
      details[team.match] = {
        name: team.name,
        sheetName: results[index].value.sheetName,
        updatedAt: results[index].value.updatedAt,
        ...parseTeamDetail(results[index].value.rows),
      };
    } else {
      errors.push(`${team.name}: ${formatLoadError(results[index].reason)}`);
    }
    return details;
  }, {});
  Object.defineProperty(details, "_errors", { value: errors, enumerable: false });
  return details;
}

async function fetchSalesSummary() {
  if (!window.SnowlineAuth?.request) return null;
  try {
    const result = await withTimeout(
      window.SnowlineAuth.request({ action: "salesSummary" }),
      SHEET_FETCH_TIMEOUT_MS,
      "매출 요약 조회 응답이 지연되고 있습니다.",
    );
    const summaryTeams = (result.teams || []).filter((team) => TEAM_SHEETS.some((item) => item.match === team.match));
    // 손익 항목이 없는 구버전 서버 응답이면 팀 시트를 직접 읽는 경로로 넘긴다.
    if (!summaryTeams.length || summaryTeams.some((team) => team.annualProfit === undefined)) return null;
    const details = summaryTeams.reduce((acc, team) => {
      acc[team.match] = {
        name: team.name,
        sheetName: team.sheetName,
        months: team.months || [],
        annualTarget: toNumber(team.annualTarget),
        annualActual: toNumber(team.annualActual),
        annualRate: toNumber(team.annualRate),
        annualPrevious: toNumber(team.annualPrevious),
        annualCost: toNumber(team.annualCost),
        annualProfit: toNumber(team.annualProfit),
        annualCollection: toNumber(team.annualCollection),
        updatedAt: team.updatedAt,
      };
      return acc;
    }, {});
    Object.defineProperty(details, "_errors", { value: result.errors || [], enumerable: false });
    return details;
  } catch (error) {
    console.warn("Sales summary load failed, falling back to sheet reads.", error);
    return null;
  }
}

async function fetchFirstTeamSheet(team) {
  const candidates = getTeamSheetCandidates(team);
  const errors = [];
  for (const sheetName of candidates) {
    try {
      return {
        rows: await fetchSheet(sheetName),
        sheetName,
        updatedAt: new Date().toISOString(),
      };
    } catch (error) {
      errors.push(`${sheetName}: ${formatLoadError(error)}`);
    }
  }
  throw new Error(errors.join(" / ") || `${team.name} 데이터를 불러오지 못했습니다.`);
}

function buildTeamsFromDetails(teamDetails = {}) {
  const teams = TEAM_SHEETS.map((team) => {
    const detail = teamDetails[team.match];
    if (!detail) return null;
    const month = detail.months?.[state.selectedMonth - 1] || { target: 0, actual: 0, rate: 0 };
    return {
      team: detail.name,
      target: detail.annualTarget,
      actual: detail.annualActual,
      rate: detail.annualRate,
      annualRate: detail.annualRate,
      annualTarget: detail.annualTarget,
      annualActual: detail.annualActual,
      monthlyRate: month.rate,
      monthlyTarget: month.target,
      monthlyActual: month.actual,
      annualPrevious: detail.annualPrevious || 0,
      annualCost: detail.annualCost || 0,
      annualProfit: detail.annualProfit || 0,
      annualCollection: detail.annualCollection || 0,
      monthlyPrevious: month.previous || 0,
      monthlyCost: month.cost || 0,
      monthlyProfit: month.profit || 0,
      monthlyCollection: month.collection || 0,
      updatedAt: detail.updatedAt,
    };
  }).filter(Boolean);

  return teams.concat(buildTeamTotal(teams));
}

const PROFIT_FIELDS = [
  "annualPrevious",
  "annualCost",
  "annualProfit",
  "annualCollection",
  "monthlyPrevious",
  "monthlyCost",
  "monthlyProfit",
  "monthlyCollection",
];

function buildTeamTotal(teams) {
  const total = teams.reduce(
    (acc, team) => {
      acc.target += team.target || 0;
      acc.actual += team.actual || 0;
      acc.annualTarget += team.annualTarget || 0;
      acc.annualActual += team.annualActual || 0;
      acc.monthlyTarget += team.monthlyTarget || 0;
      acc.monthlyActual += team.monthlyActual || 0;
      PROFIT_FIELDS.forEach((field) => {
        acc[field] += team[field] || 0;
      });
      return acc;
    },
    {
      team: "통합합계",
      target: 0,
      actual: 0,
      annualTarget: 0,
      annualActual: 0,
      monthlyTarget: 0,
      monthlyActual: 0,
      ...Object.fromEntries(PROFIT_FIELDS.map((field) => [field, 0])),
    },
  );

  return {
    ...total,
    rate: total.target ? total.actual / total.target : 0,
    annualRate: total.annualTarget ? total.annualActual / total.annualTarget : 0,
    monthlyRate: total.monthlyTarget ? total.monthlyActual / total.monthlyTarget : 0,
    updatedAt: getLatestUpdatedAt(teams),
  };
}

function parseInventoryRanking(products) {
  return products
    .slice()
    .sort((a, b) => compareInventoryProducts(a, b, state.productSort))
    .slice(0, 20)
    .map((product, index) => ({
      rank: index + 1,
      code: product.code,
      name: product.name,
      quantity: product.turnover,
      stock: product.stock,
      amount: product.amount,
    }));
}

function parseInventoryProducts(rows) {
  return rows
    .slice(2)
    .map((row) => {
      const salesQuantity = toNumber(row[INVENTORY_COLUMNS.salesQuantity]);
      const stock = toNumber(row[INVENTORY_COLUMNS.periodStock]);
      const amount = toNumber(row[INVENTORY_COLUMNS.periodCostAmount]);
      const turnover = stock ? (salesQuantity / stock) * (365 / state.inventoryCriteria.periodDays) : 0;
      const code = String(row[INVENTORY_COLUMNS.code] || "").trim();
      return {
        code,
        name: row[INVENTORY_COLUMNS.name],
        salePrice: toNumber(row[INVENTORY_COLUMNS.salePrice]),
        stock,
        amount,
        status: getTurnoverStatus(turnover),
        turnover,
      };
    })
    .filter(
      (row) =>
        // 시트 집계식과 동일: 상품코드가 있고 총재고가 0보다 큰 품목 전체.
        row.code && row.stock > 0,
    );
}

function render() {
  const products = filterRows(state.products, ["code", "name"]);
  const teams = filterRows(state.teams, ["team"]);

  renderKpis();
  renderMonthToggle();
  renderTeamBars(teams);
  renderAchievementTables(teams);
  renderInventory();
  renderProducts(els.topProductsBody, products.slice(0, 10));
  renderProducts(els.productsBody, products);
  renderSales(teams);
  renderProfit(teams);
  renderInventoryRisk();
  renderReports(teams);
}

function renderMonthToggle() {
  els.monthToggle.innerHTML = Array.from({ length: 12 }, (_, index) => {
    const month = index + 1;
    const active = month === state.selectedMonth ? "active" : "";
    return `<button class="${active}" type="button" data-month="${month}" aria-pressed="${active ? "true" : "false"}">${month}월</button>`;
  }).join("");
}

function renderKpis() {
  const total = state.teams.find((team) => team.team === "통합합계");

  const cards = [
    ["총 매출목표액", formatWon(total?.target || 0), `현재 달성률 ${formatPercent(total?.rate || 0)}`],
    ["현재 달성매출액", formatWon(total?.actual || 0), `목표 대비 ${formatPercent(total?.rate || 0)}`],
    ["월간 달성매출액", formatWon(total?.monthlyActual || 0), `월간 목표 ${formatWon(total?.monthlyTarget || 0)}`],
  ];

  els.kpiGrid.innerHTML = cards
    .map(
      ([label, value, note]) =>
        `<article class="kpi-card"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong><small>${escapeHtml(note)}</small></article>`,
    )
    .join("");
}

function renderTeamBars(teams) {
  if (!teams.length) return renderEmpty(els.teamBars, "팀별 실적 데이터가 없습니다.");

  els.teamBars.innerHTML = teams
    .map((team) => {
      const percent = clampPercent(team.rate);
      const statusClass = team.rate >= 1 ? "complete" : team.rate >= 0.7 ? "good" : team.rate >= 0.4 ? "watch" : "low";
      const teamName = escapeHtml(team.team);
      return `<div class="bar-row">
        <span class="bar-label">${teamName}</span>
        <progress class="bar-progress ${statusClass}" value="${percent}" max="100" aria-label="${escapeAttribute(`${team.team} 달성률 ${formatPercent(team.rate)}`)}">${percent}%</progress>
        <span class="bar-value">
          <strong>${formatPercent(team.rate)}</strong>
          <small>연간 ${formatPercent(team.annualRate)} · 월간 ${formatPercent(team.monthlyRate)}</small>
          <small class="bar-updated">업데이트 ${escapeHtml(formatTeamUpdatedAt(team.updatedAt))}</small>
        </span>
      </div>`;
    })
    .join("");
}

function renderAchievementTables(teams) {
  const visibleTeams = teams.filter((team) => team.team !== "통합합계");
  els.monthlyAchievementTitle.textContent = `${state.selectedMonth}월 목표달성률`;
  renderAchievementTable(els.monthlyAchievementBody, visibleTeams, "monthly");
  renderAchievementTable(els.annualAchievementBody, visibleTeams, "annual");
}

function renderAchievementTable(target, teams, period) {
  if (!teams.length) return renderTableEmpty(target, 4, "팀별 목표 데이터가 없습니다.");

  target.innerHTML = teams
    .map((team) => {
      const targetAmount = period === "monthly" ? team.monthlyTarget : team.annualTarget;
      const actualAmount = period === "monthly" ? team.monthlyActual : team.annualActual;
      const rate = period === "monthly" ? team.monthlyRate : team.annualRate;
      return `<tr>
        <td>${escapeHtml(team.team)}</td>
        <td>${formatWon(targetAmount)}</td>
        <td>${formatWon(actualAmount)}</td>
        <td>
          <span class="rate-pill ${getRateClass(rate)}">${formatPercent(rate)}</span>
        </td>
      </tr>`;
    })
    .join("");
}

function renderInventory() {
  if (!state.inventory.length) return renderEmpty(els.inventoryGrid, "재고 트리거 데이터가 없습니다.");
  els.inventoryGrid.innerHTML = state.inventory
    .map((item) => `<button class="inventory-item" type="button" data-status="${escapeAttribute(item.label)}">
      <span>${escapeHtml(item.label)}</span>
      <strong>${formatNumber(item.value)}</strong>
      <small>연간 회전율 기준 상세 보기</small>
    </button>`)
    .join("");

  els.inventoryGrid.querySelectorAll(".inventory-item").forEach((button) => {
    button.addEventListener("click", () => openInventoryModal(button.dataset.status));
  });
}

function renderSales(teams) {
  if (!teams.length) return renderTableEmpty(els.salesBody, 5, "팀별 실적 데이터가 없습니다.");
  els.salesBody.innerHTML = teams
    .map((team) => `<tr>
      <td>${escapeHtml(team.team)}</td>
      <td>${formatWon(team.target)}</td>
      <td>${formatWon(team.actual)}</td>
      <td>${formatPercent(team.rate)}</td>
      <td class="progress-cell"><progress class="mini-progress" value="${clampPercent(team.rate)}" max="100" aria-label="${escapeAttribute(`${team.team} 달성률 ${formatPercent(team.rate)}`)}">${formatPercent(team.rate)}</progress></td>
    </tr>`)
    .join("");
}

function renderProfit(teams) {
  if (!els.profitAnnualBody || !els.profitMonthlyBody) return;
  if (els.profitMonthlyTitle) els.profitMonthlyTitle.textContent = `${state.selectedMonth}월 손익·수금`;
  renderProfitTable(els.profitAnnualBody, teams, "annual");
  renderProfitTable(els.profitMonthlyBody, teams, "monthly");
}

function renderProfitTable(target, teams, period) {
  if (!teams.length) return renderTableEmpty(target, 8, "팀별 손익 데이터가 없습니다.");

  target.innerHTML = teams
    .map((team) => {
      const actual = period === "monthly" ? team.monthlyActual : team.annualActual;
      const previous = team[`${period}Previous`] || 0;
      const cost = team[`${period}Cost`] || 0;
      const profit = team[`${period}Profit`] || 0;
      const collection = team[`${period}Collection`] || 0;
      const lossClass = profit < 0 ? "amount-negative" : "";
      return `<tr>
        <td>${escapeHtml(team.team)}</td>
        <td>${formatWon(previous)}</td>
        <td>${formatWon(actual)}</td>
        <td>${previous ? formatPercent(actual / previous) : "-"}</td>
        <td>${formatWon(cost)}</td>
        <td class="${lossClass}">${formatWon(profit)}</td>
        <td class="${lossClass}">${actual ? formatPercent(profit / actual) : "-"}</td>
        <td>${formatWon(collection)}</td>
      </tr>`;
    })
    .join("");
}

function renderProducts(target, products) {
  if (!products.length) return renderTableEmpty(target, 6, "제품 판매 데이터가 없습니다.");
  target.innerHTML = products
    .map((product) => `<tr>
      <td>${product.rank}</td>
      <td>${escapeHtml(product.code)}</td>
      <td class="product-name">${escapeHtml(product.name)}</td>
      <td>${formatNumber(product.quantity)}</td>
      <td>${formatNumber(product.stock)}</td>
      <td>${formatWon(product.amount)}</td>
    </tr>`)
    .join("");
}

function renderInventoryRisk() {
  if (!els.inventoryRiskBody) return;
  const products = getInventoryRiskProducts();
  els.inventoryRiskSummary.textContent = products.length
    ? `위험/관심/고려 ${formatNumber(products.length)}개`
    : "재고 위험 품목 없음";

  if (!products.length) {
    renderTableEmpty(els.inventoryRiskBody, 7, "재고 위험 품목이 없습니다.");
    return;
  }

  els.inventoryRiskBody.innerHTML = products.slice(0, 50)
    .map((product) => `<tr>
      <td><span class="status-pill ${getInventoryStatusKey(product.status)}">${escapeHtml(INVENTORY_STATUS_LABELS[product.status] || product.status)}</span></td>
      <td>${escapeHtml(product.code)}</td>
      <td class="product-name">${escapeHtml(product.name)}</td>
      <td>${formatNumber(product.turnover)}</td>
      <td>${formatNumber(product.stock)}</td>
      <td>${formatWon(product.amount)}</td>
      <td>${escapeHtml(getInventoryActionLabel(product.status))}</td>
    </tr>`)
    .join("");
}

function renderReports(teams) {
  if (!els.reportSummaryGrid || !els.reportIssueBody) return;
  const total = teams.find((team) => team.team === "통합합계") || {};
  const riskProducts = getInventoryRiskProducts();
  const cards = [
    { label: "매출 목표", value: formatWon(total.target || 0), sub: `달성률 ${formatPercent(total.rate || 0)}` },
    { label: "현재 실적", value: formatWon(total.actual || 0), sub: `월간 ${formatPercent(total.monthlyRate || 0)}` },
    { label: "재고 위험", value: `${formatNumber(riskProducts.length)}개`, sub: `위험/관심/고려 품목` },
  ];

  els.reportSummaryGrid.innerHTML = cards
    .map((card) => `<div class="report-card">
      <span>${escapeHtml(card.label)}</span>
      <strong>${escapeHtml(card.value)}</strong>
      <small>${escapeHtml(card.sub)}</small>
    </div>`)
    .join("");

  const issues = buildActionItems(teams);
  if (!issues.length) {
    renderTableEmpty(els.reportIssueBody, 5, "주요 이슈가 없습니다.");
    return;
  }
  els.reportIssueBody.innerHTML = issues.slice(0, 12).map((item) => renderActionRow(item)).join("");
}

function buildActionItems(teams) {
  const actions = [];
  teams
    .filter((team) => team.team !== "통합합계" && team.monthlyRate < 0.7)
    .forEach((team) => {
      actions.push({
        type: "매출",
        item: team.team,
        basis: `${state.selectedMonth}월 달성률 ${formatPercent(team.monthlyRate)}`,
        priority: team.monthlyRate < 0.4 ? "높음" : "보통",
        status: "확인",
      });
    });

  getInventoryRiskProducts().slice(0, 12).forEach((product) => {
    actions.push({
      type: "재고",
      item: product.name,
      basis: `${product.status} · 재고금액(원가) ${formatWon(product.amount)}`,
      priority: product.status === "위험" ? "높음" : "보통",
      status: "검토",
    });
  });

  return actions.sort((a, b) => getPriorityRank(a.priority) - getPriorityRank(b.priority));
}

function renderActionRow(item) {
  return `<tr>
    <td>${escapeHtml(item.type)}</td>
    <td class="product-name">${escapeHtml(item.item)}</td>
    <td>${escapeHtml(item.basis)}</td>
    <td><span class="status-pill ${getPriorityClass(item.priority)}">${escapeHtml(item.priority)}</span></td>
    <td>${escapeHtml(item.status)}</td>
  </tr>`;
}

function getInventoryRiskProducts() {
  return state.inventoryProducts
    .filter((product) => ["위험", "관심", "고려"].includes(product.status))
    .sort((a, b) => {
      const priority = { 위험: 0, 관심: 1, 고려: 2 };
      return priority[a.status] - priority[b.status] || b.amount - a.amount;
    });
}

function getInventoryActionLabel(status) {
  if (status === "위험") return "행사 진행";
  if (status === "관심") return "행사 기획";
  return "행사 고려";
}

function getPriorityRank(priority) {
  return priority === "높음" ? 0 : priority === "보통" ? 1 : 2;
}

function getPriorityClass(priority) {
  return priority === "높음" ? "danger" : priority === "보통" ? "watch" : "safe";
}

function formatUrl(url) {
  if (!url) return "-";
  return `<a href="${escapeAttribute(url)}" target="_blank" rel="noreferrer">열기</a>`;
}

function setupAdminView(user) {
  document.body.classList.toggle("auth-admin", user?.role === "admin");
}

async function loadMembers() {
  if (!document.body.classList.contains("auth-admin")) return;
  if (!els.membersBody || !els.membersSummary) return;

  els.membersSummary.textContent = "회원 목록을 불러오는 중입니다.";
  renderTableEmpty(els.membersBody, 7, "회원 목록을 불러오는 중입니다.");

  try {
    const result = await window.SnowlineAuth.request({ action: "listUsers" });
    renderMembers(result.users || []);
  } catch (error) {
    els.membersSummary.textContent = error.message || "회원 목록을 불러오지 못했습니다.";
    renderTableEmpty(els.membersBody, 7, "회원 목록을 불러오지 못했습니다.");
  }
}

function renderMembers(users) {
  const counts = users.reduce((acc, user) => {
    acc[user.status] = (acc[user.status] || 0) + 1;
    return acc;
  }, {});
  els.membersSummary.textContent = `전체 ${formatNumber(users.length)}명 · 승인 ${formatNumber(counts.approved || 0)}명 · 대기 ${formatNumber(counts.pending || 0)}명 · 차단 ${formatNumber(counts.rejected || 0)}명`;

  if (!users.length) {
    renderTableEmpty(els.membersBody, 7, "등록된 회원이 없습니다.");
    return;
  }

  els.membersBody.innerHTML = users
    .map((user) => `<tr>
      <td>${escapeHtml(user.userId)}</td>
      <td>${escapeHtml(user.displayName)}</td>
      <td>${escapeHtml(getRoleLabel(user.role))}</td>
      <td><span class="status-pill ${escapeAttribute(user.status)}">${escapeHtml(getMemberStatusLabel(user.status))}</span></td>
      <td>${escapeHtml(formatDateTime(user.createdAt))}</td>
      <td>${escapeHtml(formatDateTime(user.lastLoginAt))}</td>
      <td class="member-actions">${renderMemberActions(user)}</td>
    </tr>`)
    .join("");
}

function renderMemberActions(user) {
  if (user.role === "admin") return `<span class="member-note">관리자 보호</span>`;
  if (user.status === "pending") {
    return `<button type="button" data-member-action="approved" data-user-id="${escapeAttribute(user.userId)}">승인</button>
      <button class="danger" type="button" data-member-action="rejected" data-user-id="${escapeAttribute(user.userId)}">반려</button>`;
  }
  if (user.status === "approved") {
    return `<button class="danger" type="button" data-member-action="rejected" data-user-id="${escapeAttribute(user.userId)}">강제 탈퇴</button>`;
  }
  return `<button type="button" data-member-action="approved" data-user-id="${escapeAttribute(user.userId)}">재승인</button>`;
}

async function updateMemberStatus(userId, status) {
  if (!userId || !status) return;
  els.membersSummary.textContent = "회원 상태를 변경하는 중입니다.";

  try {
    await window.SnowlineAuth.request({ action: "setUserStatus", userId, status });
    await loadMembers();
  } catch (error) {
    els.membersSummary.textContent = error.message || "회원 상태를 변경하지 못했습니다.";
  }
}

function getRoleLabel(role) {
  return role === "admin" ? "관리자" : "일반";
}

function getMemberStatusLabel(status) {
  if (status === "approved") return "승인";
  if (status === "pending") return "대기";
  if (status === "rejected") return "차단";
  return status || "-";
}

function formatDateTime(value) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("ko-KR");
}

function formatTeamUpdatedAt(value) {
  if (!value) return "확인 안됨";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("ko-KR", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getLatestUpdatedAt(teams) {
  return teams
    .map((team) => new Date(team.updatedAt).getTime())
    .filter(Number.isFinite)
    .sort((a, b) => b - a)[0];
}

function filterRows(rows, keys) {
  if (!state.query) return rows;
  return rows.filter((row) => keys.some((key) => String(row[key] || "").toLowerCase().includes(state.query)));
}

function setStatus(type, message, sheetStatus) {
  els.statusStrip.className = `status-strip ${type === "ready" ? "ready" : type === "error" ? "error" : ""}`;
  els.lastUpdated.textContent = message;
  els.sheetStatus.textContent = sheetStatus;
}

function renderEmpty(target, message) {
  target.innerHTML = `<div class="empty-state">${escapeHtml(message)}</div>`;
}

function renderTableEmpty(target, colSpan, message) {
  target.innerHTML = `<tr><td class="empty-state" colspan="${colSpan}">${escapeHtml(message)}</td></tr>`;
}

function openInventoryModal(statusLabel) {
  state.activeInventoryStatus = statusLabel;
  syncSortButtons("[data-modal-sort]", state.modalSort);
  const statusKey = getInventoryStatusKey(statusLabel);
  const summaryCount = state.inventory.find((item) => item.label === statusLabel)?.value || 0;
  const products = state.inventoryProducts
    .filter((product) => statusKey === "all" || getInventoryStatusKey(product.status) === statusKey)
    .sort((a, b) => compareInventoryProducts(a, b, state.modalSort));

  els.inventoryModalTitle.textContent = `${statusLabel} 제품 리스트`;
  els.inventoryModalSubtitle.textContent =
    statusKey === "all"
      ? `제품회전율 시트의 기간재고 원가 기준 전체 ${formatNumber(products.length)}개를 ${getSortLabel(state.modalSort)}으로 정렬했습니다.`
      : `제품회전율 시트의 기간재고 원가 기준 ${formatNumber(summaryCount)}개 상품을 ${getSortLabel(state.modalSort)}으로 정렬했습니다.`;

  if (!products.length) {
    renderTableEmpty(els.inventoryModalBody, 7, "제품회전율 시트 기준 해당 상태 제품이 없습니다.");
  } else {
    els.inventoryModalBody.innerHTML = products
      .map((product) => `<tr>
        <td>${escapeHtml(INVENTORY_STATUS_LABELS[product.status] || product.status)}</td>
        <td>${escapeHtml(product.code)}</td>
        <td class="product-name">${escapeHtml(product.name)}</td>
        <td>${formatNumber(product.turnover)}</td>
        <td>${formatNumber(product.stock)}</td>
        <td>${formatWon(product.salePrice)}</td>
        <td>${formatWon(product.amount)}</td>
      </tr>`)
      .join("");
  }

  els.inventoryModal.classList.add("open");
  els.inventoryModal.setAttribute("aria-hidden", "false");
}

function closeInventoryModal() {
  els.inventoryModal.classList.remove("open");
  els.inventoryModal.setAttribute("aria-hidden", "true");
  state.activeInventoryStatus = "";
}

function getInventoryStatusKey(label) {
  if (label.includes("관심")) return "watch";
  if (label.includes("고려")) return "clearance";
  if (label.includes("위험")) return "danger";
  if (label.includes("안전")) return "safe";
  return "all";
}

function getTurnoverStatus(turnover) {
  const criteria = state.inventoryCriteria;
  if (turnover >= criteria.safe) return "안전";
  if (turnover >= criteria.consider) return "고려";
  if (turnover >= criteria.watch) return "관심";
  return "위험";
}

function normalizeInventoryCriteria(criteria = {}) {
  const pick = (key) => {
    const value = Number(criteria?.[key]);
    return Number.isFinite(value) && value > 0 ? value : DEFAULT_INVENTORY_CRITERIA[key];
  };
  return { safe: pick("safe"), consider: pick("consider"), watch: pick("watch"), periodDays: pick("periodDays") };
}

function getRateClass(rate) {
  if (rate >= 1) return "complete";
  if (rate >= 0.7) return "good";
  if (rate >= 0.4) return "watch";
  return "low";
}

function compareInventoryProducts(a, b, sortKey) {
  if (sortKey === "turnover-asc") return a.turnover - b.turnover;
  if (sortKey === "turnover-desc") return b.turnover - a.turnover;
  return b.amount - a.amount;
}

function getSortLabel(sortKey) {
  if (sortKey === "turnover-asc") return "회전율 낮은순";
  if (sortKey === "turnover-desc") return "회전율 높은순";
  return "재고금액(원가)순";
}

function syncSortButtons(selector, activeValue) {
  document.querySelectorAll(selector).forEach((button) => {
    const value = button.dataset.productSort || button.dataset.modalSort;
    button.classList.toggle("active", value === activeValue);
  });
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => HTML_ENTITIES[char]);
}

function escapeAttribute(value) {
  return escapeHtml(value);
}

function clampPercent(rate) {
  return Math.min(100, Math.max(0, Number(rate || 0) * 100));
}

function toNumber(value) {
  if (typeof value === "number") return value;
  const normalized = String(value || "").replace(/[₩,%\s,]/g, "");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatNumber(value) {
  return Number(value || 0).toLocaleString("ko-KR");
}

function formatWon(value) {
  return `${formatNumber(Math.round(value || 0))}원`;
}

function formatPercent(value) {
  return `${((value || 0) * 100).toFixed(1)}%`;
}

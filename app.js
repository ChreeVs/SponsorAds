const FAVORITES_KEY = "sponsorads-campaign-favorites-v1";
const ARCHIVED_ACCOUNTS_KEY = "sponsorads-archived-accounts-v1";
const ARCHIVED_SOURCES_KEY = "sponsorads-archived-sources-v1";
const SOURCE_LINKS_KEY = "sponsorads-source-account-links-v1";
const DEFAULT_IMAGE = "assets/default-creative.svg";

const seedState = {
  target: {
    accountKey: "",
    adAccountId: "",
    campaignId: "",
    adsetId: "",
    ruleId: "",
    adNamePattern: "ADV - {platform} - {post}"
  },
  filters: {
    account: "",
    campaign: "",
    rule: "",
    posts: "",
    showArchivedAccounts: false,
    showArchivedSources: false
  },
  createActive: false,
  activePlatform: "Facebook",
  sourceId: "",
  selectedIds: [],
  queue: [],
  favoriteCampaigns: loadFavoriteCampaigns(),
  archivedAccounts: loadArchivedAccounts(),
  archivedSources: loadArchivedSources(),
  sourceAccountLinks: loadSourceAccountLinks(),
  accountPickerOpen: false,
  adAccounts: [],
  campaigns: [],
  adsets: [],
  rules: [],
  facebookPages: [],
  instagramAccounts: [],
  sourcesMode: "configured",
  sourcesNote: "",
  publishedPosts: [],
  postsError: "",
  loading: {
    config: false,
    campaigns: false,
    adsets: false,
    rules: false,
    posts: false,
    creating: false,
    setup: false
  },
  results: [],
  resultSummary: null,
  auth: {
    loading: false,
    loginConfigured: false,
    loggedIn: false,
    hasFallbackToken: false,
    canUseMeta: false,
    tokenSource: "missing",
    loginUrl: "/auth/facebook",
    user: null,
    expiresAt: null,
    error: ""
  }
};

let state = structuredClone(seedState);
let visiblePostIds = [];

const els = {
  summaryAccount: document.querySelector("#summaryAccount"),
  summarySource: document.querySelector("#summarySource"),
  summaryCampaign: document.querySelector("#summaryCampaign"),
  summaryAdset: document.querySelector("#summaryAdset"),
  metricAvailable: document.querySelector("#metricAvailable"),
  metricSelected: document.querySelector("#metricSelected"),
  metricQueued: document.querySelector("#metricQueued"),
  accountSearch: document.querySelector("#accountSearch"),
  showArchivedAccounts: document.querySelector("#showArchivedAccounts"),
  accountList: document.querySelector("#accountList"),
  sourceList: document.querySelector("#sourceList"),
  sourceNote: document.querySelector("#sourceNote"),
  sourceLinkPanel: document.querySelector("#sourceLinkPanel"),
  sourceAccountSelect: document.querySelector("#sourceAccountSelect"),
  saveSourceLinkBtn: document.querySelector("#saveSourceLinkBtn"),
  clearSourceLinkBtn: document.querySelector("#clearSourceLinkBtn"),
  sourceLinkStatus: document.querySelector("#sourceLinkStatus"),
  platformSelect: document.querySelector("#platformSelect"),
  showArchivedSources: document.querySelector("#showArchivedSources"),
  searchInput: document.querySelector("#searchInput"),
  postLibrary: document.querySelector("#postLibrary"),
  queueList: document.querySelector("#queueList"),
  campaignSearch: document.querySelector("#campaignSearch"),
  campaignSelect: document.querySelector("#campaignSelect"),
  campaignFavoriteBtn: document.querySelector("#campaignFavoriteBtn"),
  campaignList: document.querySelector("#campaignList"),
  adsetList: document.querySelector("#adsetList"),
  ruleSearch: document.querySelector("#ruleSearch"),
  ruleList: document.querySelector("#ruleList"),
  adNamePattern: document.querySelector("#adNamePattern"),
  activeStatusCheckbox: document.querySelector("#activeStatusCheckbox"),
  resultCard: document.querySelector("#resultCard"),
  resultList: document.querySelector("#resultList"),
  authCard: document.querySelector("#authCard"),
  authStatus: document.querySelector("#authStatus"),
  authDetail: document.querySelector("#authDetail"),
  loginBtn: document.querySelector("#loginBtn"),
  logoutBtn: document.querySelector("#logoutBtn"),
  setupPanel: document.querySelector("#setupPanel"),
  setupAppId: document.querySelector("#setupAppId"),
  setupAppSecret: document.querySelector("#setupAppSecret"),
  setupLoginConfigId: document.querySelector("#setupLoginConfigId"),
  saveSetupBtn: document.querySelector("#saveSetupBtn"),
  setupStatus: document.querySelector("#setupStatus"),
  exportDialog: document.querySelector("#exportDialog"),
  exportOutput: document.querySelector("#exportOutput"),
  createAdsBtn: document.querySelector("#createAdsBtn"),
  createAdsBtnBottom: document.querySelector("#createAdsBtnBottom")
};

async function api(path, options) {
  const response = await fetch(path, options);
  const payload = await response.json();
  if (!response.ok || payload.error) {
    const error = new Error(payload.error || "Errore API locale");
    error.logFile = payload.logFile || "";
    throw error;
  }
  return payload;
}

async function loadConfig() {
  if (!state.auth.canUseMeta) {
    resetMetaData();
    state.sourcesNote = state.auth.loginConfigured
      ? "Accedi con Facebook per caricare account, pagine e post."
      : "Questa copia di SponsorAds non ha il login Facebook attivo. Chiedi una versione configurata.";
    render();
    return;
  }

  setLoading("config", true);
  render();

  try {
    const config = await api("/api/meta/config");
    state.adAccounts = config.adAccounts || [];
    state.facebookPages = config.facebookPages || [];
    state.instagramAccounts = config.instagramAccounts || [];
    state.sourcesMode = "configured";
    state.sourcesNote = config.adAccountsError
      ? `Account non disponibili: ${config.adAccountsError}`
      : "Scegli un account per caricare fonti e post.";

    if (!selectedAccount() && state.adAccounts.length) selectAccount(firstUsableAccount() || state.adAccounts[0]);

    render();
    await loadAccountWorkspace();
  } catch (error) {
    state.sourcesNote = `Non riesco a leggere Meta: ${error.message}`;
    showEmpty(els.postLibrary, state.sourcesNote);
  } finally {
    setLoading("config", false);
    render();
  }
}

async function loadAuth() {
  state.auth.loading = true;
  render();

  try {
    const status = await api("/api/auth/status");
    state.auth = {
      ...state.auth,
      ...status,
      loginUrl: status.loginUrl || "/auth/facebook",
      error: "",
      loading: false
    };
  } catch (error) {
    state.auth = {
      ...state.auth,
      loading: false,
      canUseMeta: false,
      error: error.message
    };
  }

  render();
}

function resetMetaData() {
  state.target.accountKey = "";
  state.target.adAccountId = "";
  state.target.campaignId = "";
  state.target.adsetId = "";
  state.target.ruleId = "";
  state.adAccounts = [];
  state.campaigns = [];
  state.adsets = [];
  state.rules = [];
  state.facebookPages = [];
  state.instagramAccounts = [];
  state.publishedPosts = [];
  state.queue = [];
  state.selectedIds = [];
  state.results = [];
  state.resultSummary = null;
}

async function loadAccountWorkspace() {
  if (!state.target.adAccountId) return;
  state.selectedIds = [];
  state.queue = [];
  state.results = [];
  state.resultSummary = null;
  await Promise.all([loadSources(), loadCampaigns(), loadRules()]);
  await loadPosts();
}

async function loadSources() {
  if (!state.target.adAccountId) return;
  state.facebookPages = [];
  state.instagramAccounts = [];
  state.sourceId = "";
  state.publishedPosts = [];
  setLoading("posts", true);
  render();

  try {
    const payload = await api(`/api/meta/sources?accountId=${encodeURIComponent(state.target.adAccountId)}`);
    state.facebookPages = payload.facebookPages || [];
    state.instagramAccounts = payload.instagramAccounts || [];
    state.sourcesMode = payload.mode || "configured";
    state.sourcesNote = payload.note || "";
    ensureSource();
  } catch (error) {
    state.sourcesNote = `Fonti non aggiornate: ${error.message}`;
    state.facebookPages = [];
    state.instagramAccounts = [];
    state.sourceId = "";
  } finally {
    setLoading("posts", false);
    render();
  }
}

async function loadCampaigns() {
  if (!state.target.adAccountId) return;
  setLoading("campaigns", true);
  render();

  try {
    const payload = await api(`/api/meta/campaigns?accountId=${encodeURIComponent(state.target.adAccountId)}`);
    state.campaigns = payload.data || [];
    if (!state.campaigns.some((campaign) => campaign.id === state.target.campaignId)) {
      state.target.campaignId = preferredCampaign()?.id || "";
    }
    await loadAdsets();
  } catch (error) {
    state.campaigns = [];
    state.target.campaignId = "";
    state.target.adsetId = "";
    state.sourcesNote = `Campagne non disponibili: ${error.message}`;
  } finally {
    setLoading("campaigns", false);
    render();
  }
}

async function loadAdsets() {
  if (!state.target.adAccountId || !state.target.campaignId) {
    state.adsets = [];
    state.target.adsetId = "";
    render();
    return;
  }

  setLoading("adsets", true);
  render();

  try {
    const params = new URLSearchParams({
      accountId: state.target.adAccountId,
      campaignId: state.target.campaignId
    });
    const payload = await api(`/api/meta/adsets?${params}`);
    state.adsets = payload.data || [];
    if (!state.adsets.some((adset) => adset.id === state.target.adsetId)) {
      state.target.adsetId = preferredActiveItem(state.adsets)?.id || state.adsets[0]?.id || "";
    }
  } catch {
    state.adsets = [];
    state.target.adsetId = "";
  } finally {
    setLoading("adsets", false);
    render();
  }
}

async function loadRules() {
  if (!state.target.adAccountId) return;
  setLoading("rules", true);
  render();

  try {
    const payload = await api(`/api/meta/rules?accountId=${encodeURIComponent(state.target.adAccountId)}`);
    state.rules = payload.data || [];
    if (!state.rules.some((rule) => rule.id === state.target.ruleId)) {
      state.target.ruleId = "";
    }
  } catch {
    state.rules = [];
    state.target.ruleId = "";
  } finally {
    setLoading("rules", false);
    render();
  }
}

async function loadPosts() {
  setLoading("posts", true);
  render();

  try {
    const sources = currentSources();
    if (!sources.length) {
      state.publishedPosts = [];
      state.postsError = "";
      return;
    }

    ensureSource();
    const source = sources.find((item) => item.id === state.sourceId);
    const endpoint = state.activePlatform === "Facebook"
      ? `/api/meta/facebook-posts?pageId=${encodeURIComponent(source.id)}`
      : `/api/meta/instagram-media?instagramId=${encodeURIComponent(source.id)}${source.pageId ? `&pageId=${encodeURIComponent(source.pageId)}` : ""}`;
    const payload = await api(endpoint);
    state.publishedPosts = (payload.data || []).map((post) => normalizePublishedPost(post, source));
    state.selectedIds = [];
    state.postsError = "";
  } catch (error) {
    state.publishedPosts = [];
    state.postsError = `Post non disponibili: ${error.message}`;
  } finally {
    setLoading("posts", false);
    render();
  }
}

function normalizePublishedPost(post, source) {
  if (state.activePlatform === "Instagram") {
    const caption = post.caption || "Post Instagram senza caption";
    return {
      id: `ig-${post.id}`,
      platform: "Instagram",
      sourcePostId: post.id,
      sourceAccountId: source.id,
      sourcePageId: source.pageId || "",
      sourceLabel: source.label,
      pageId: source.pageId || "",
      permalink: post.permalink || "",
      adName: `ADV - IG - ${caption.slice(0, 42)}`,
      caption,
      thumbnail: post.thumbnail_url || post.media_url || DEFAULT_IMAGE,
      publishedAt: post.timestamp || ""
    };
  }

  const caption = post.message || post.attachments?.data?.[0]?.title || "Post Facebook senza testo";
  return {
    id: `fb-${post.id}`,
    platform: "Facebook",
    sourcePostId: post.id,
    sourceAccountId: source.id,
    sourceLabel: source.label,
    permalink: post.permalink_url || "",
    adName: `ADV - FB - ${caption.slice(0, 42)}`,
    caption,
    thumbnail: post.full_picture || DEFAULT_IMAGE,
    publishedAt: post.created_time || ""
  };
}

function render() {
  syncInputs();
  renderAuth();
  renderSetup();
  renderSummary();
  renderAccounts();
  renderSources();
  renderSourceLinkPanel();
  renderLibrary();
  renderQueue();
  renderCampaigns();
  renderAdsets();
  renderRules();
  renderResults();
}

function renderAuth() {
  if (!els.authCard) return;

  const auth = state.auth;
  const name = auth.user?.name || "";
  const expires = auth.expiresAt ? `Scade il ${formatDate(auth.expiresAt)}` : "";

  let status = "Accesso non collegato";
  let detail = "Accedi con Facebook per usare le risorse disponibili sul tuo account.";

  if (auth.loading) {
    status = "Controllo accesso...";
    detail = "Sto verificando il collegamento locale a Meta.";
  } else if (auth.error) {
    status = "Accesso da controllare";
    detail = auth.error;
  } else if (auth.loggedIn) {
    status = name ? `Collegato come ${name}` : "Collegato con Facebook";
    detail = expires || "Token salvato solo su questo PC.";
  } else if (auth.tokenSource === "env") {
    status = "Token locale attivo";
    detail = "Puoi continuare cosi oppure fare login con Facebook per usare un accesso personale.";
  } else if (!auth.loginConfigured) {
    status = "Login Facebook non attivo";
    detail = "Questa copia deve essere preparata prima dell'uso.";
  }

  els.authStatus.textContent = status;
  els.authDetail.textContent = detail;
  els.loginBtn.href = auth.loginUrl || "/auth/facebook";
  els.loginBtn.textContent = auth.loggedIn ? "Cambia account" : "Accedi con Facebook";
  els.loginBtn.hidden = !auth.loginConfigured;
  els.logoutBtn.hidden = !auth.loggedIn;
  els.authCard.classList.toggle("connected", auth.loggedIn || auth.tokenSource === "env");
  els.authCard.classList.toggle("missing", !auth.canUseMeta && !auth.loading);
}

function renderSetup() {
  if (!els.setupPanel) return;

  const setupRequired = !state.auth.loading && !state.auth.loginConfigured;
  document.body.classList.toggle("setup-required", setupRequired);
  els.setupPanel.hidden = !setupRequired;
  els.saveSetupBtn.disabled = state.loading.setup;
  els.saveSetupBtn.textContent = state.loading.setup ? "Salvo..." : "Salva configurazione";

  if (setupRequired && state.auth.appId && !els.setupAppId.value) {
    els.setupAppId.value = state.auth.appId;
  }

  if (setupRequired && els.setupAppSecret && state.auth.hasAppSecret) {
    els.setupAppSecret.placeholder = "Gia salvato";
  }
}

function syncInputs() {
  els.accountSearch.value = state.filters.account;
  els.campaignSearch.value = state.filters.campaign;
  els.ruleSearch.value = state.filters.rule;
  els.searchInput.value = state.filters.posts;
  els.platformSelect.value = state.activePlatform;
  els.showArchivedAccounts.checked = state.filters.showArchivedAccounts;
  els.showArchivedSources.checked = state.filters.showArchivedSources;
  els.adNamePattern.value = state.target.adNamePattern;
  els.activeStatusCheckbox.checked = state.createActive;
  els.sourceNote.textContent = state.sourcesNote || "";
  els.sourceNote.classList.toggle("business", ["business", "mapped", "login"].includes(state.sourcesMode));
}

function renderSummary() {
  els.summaryAccount.textContent = selectedAccount()?.name || "Non selezionato";
  els.summarySource.textContent = selectedSource()?.label || "Non selezionata";
  els.summaryCampaign.textContent = selectedCampaign()?.name || "Non selezionata";
  els.summaryAdset.textContent = selectedAdset()?.name || "Automatico";
  els.metricAvailable.textContent = state.publishedPosts.length;
  els.metricSelected.textContent = state.selectedIds.length;
  els.metricQueued.textContent = state.queue.length;

  const canCreate = state.queue.length > 0 && state.target.adAccountId && state.target.campaignId && state.target.adsetId && !state.loading.creating;
  const label = state.loading.creating ? "Inserisco..." : state.createActive ? "Inserisci post attivi" : "Inserisci post in pausa";
  els.createAdsBtn.disabled = !canCreate;
  els.createAdsBtnBottom.disabled = !canCreate;
  els.createAdsBtn.textContent = label;
  els.createAdsBtnBottom.textContent = label;
}

function renderAccounts() {
  const selected = selectedAccount();
  const browsingAccounts = state.accountPickerOpen || state.filters.account.trim() || state.filters.showArchivedAccounts || !selected;

  if (selected && !browsingAccounts) {
    renderSelectedAccount(selected);
    return;
  }

  const accounts = filteredItems(state.adAccounts, state.filters.account, accountText)
    .filter((account) => state.filters.showArchivedAccounts || !isArchivedAccount(account));
  if (!accounts.length) {
    showEmpty(els.accountList, state.loading.config ? "Carico account..." : "Nessun account trovato. Prova a mostrare anche gli archiviati.");
    return;
  }

  const groups = groupAccountsByBusiness(accounts);
  els.accountList.innerHTML = groups.map((group) => `
    <section class="account-group">
      <div class="account-group-heading">
        <strong>${escapeHtml(group.name)}</strong>
        <span>${group.accounts.length} account pubblicitari</span>
      </div>
      <div class="account-group-list">
        ${group.accounts.map((account) => {
          const key = accountKey(account);
          const archived = isArchivedAccount(account);
          return `
            <article class="account-row${key === state.target.accountKey ? " selected" : ""}${archived ? " archived" : ""}">
              <button class="account-main" type="button" data-action="select-account" data-key="${escapeHtml(key)}">
                <strong>${escapeHtml(account.name || account.id)}</strong>
                <small>Account pubblicitario | ${escapeHtml(account.id)} | ${escapeHtml(account.currency || "valuta n/d")}</small>
              </button>
              <button class="ghost-button account-archive" type="button" data-action="toggle-account-archive" data-key="${escapeHtml(key)}">
                ${archived ? "Ripristina" : "Archivia"}
              </button>
            </article>
          `;
        }).join("")}
      </div>
    </section>
  `).join("");
}

function renderSelectedAccount(account) {
  const key = accountKey(account);
  const archived = isArchivedAccount(account);
  els.accountList.innerHTML = `
    <section class="account-group account-focus">
      <div class="account-group-heading">
        <strong>Account scelto</strong>
        <span>${escapeHtml(businessNameForAccount(account))}</span>
      </div>
      <article class="account-row selected${archived ? " archived" : ""}">
        <div class="account-main static-account">
          <strong>${escapeHtml(account.name || account.id)}</strong>
          <small>Account pubblicitario | ${escapeHtml(account.id)} | ${escapeHtml(account.currency || "valuta n/d")}</small>
        </div>
        <button class="ghost-button account-archive" type="button" data-action="toggle-account-archive" data-key="${escapeHtml(key)}">
          ${archived ? "Ripristina" : "Archivia"}
        </button>
        <button class="secondary-button account-change" type="button" data-action="open-account-picker">
          Cambia
        </button>
      </article>
    </section>
  `;
}

function renderSources() {
  const sources = currentSources();

  if (!sources.length) {
    const hasArchived = allSourcesForActivePlatform()
      .some((source) => sourceVisibleForCurrentAccount(source) && isArchivedSource(source));
    const message = hasArchived && !state.filters.showArchivedSources
      ? "Nessuna fonte visibile. Mostra le fonti archiviate per ripristinarle."
      : "Nessuna fonte disponibile.";
    showEmpty(els.sourceList, state.loading.posts ? "Carico fonti..." : message);
    return;
  }

  els.sourceList.innerHTML = sources.map((source) => `
    <article class="source-pill${source.id === state.sourceId ? " selected" : ""}${isArchivedSource(source) ? " archived" : ""}">
      <button class="source-main" type="button" data-action="select-source" data-id="${escapeHtml(source.id)}">
        <strong>${escapeHtml(source.label || source.id)}</strong>
        <span>${escapeHtml(source.pageName || source.name || source.id)}</span>
        ${sourceLinkingAvailable() ? `<small>${escapeHtml(sourceLinkLabel(source))}</small>` : ""}
      </button>
      <button class="ghost-button source-archive" type="button" data-action="toggle-source-archive" data-id="${escapeHtml(source.id)}">
        ${isArchivedSource(source) ? "Ripristina" : "Archivia"}
      </button>
    </article>
  `).join("");
}

function renderSourceLinkPanel() {
  if (!els.sourceLinkPanel) return;

  const source = selectedSource();
  if (!sourceLinkingAvailable() || !source || !state.adAccounts.length) {
    els.sourceLinkPanel.hidden = true;
    return;
  }

  const linkedAccountKey = linkedAccountKeyForSource(source);
  const currentAccount = selectedAccount();
  const currentAccountKey = state.target.accountKey || (currentAccount ? accountKey(currentAccount) : "");
  const selectValue = linkedAccountKey || currentAccountKey;
  const linkedAccount = accountByKey(linkedAccountKey);

  els.sourceLinkPanel.hidden = false;
  els.sourceAccountSelect.innerHTML = state.adAccounts.map((account) => {
    const key = accountKey(account);
    const label = `${account.name || account.id} - ${account.id}`;
    return `<option value="${escapeHtml(key)}">${escapeHtml(label)}</option>`;
  }).join("");
  els.sourceAccountSelect.value = selectValue;
  els.clearSourceLinkBtn.disabled = !linkedAccountKey;
  els.sourceLinkStatus.textContent = linkedAccount
    ? `Fonte collegata a ${linkedAccount.name || linkedAccount.id}.`
    : "Fonte non ancora collegata: scegli l'account pubblicitario corretto e salva.";
}

function renderLibrary() {
  if (state.loading.posts) {
    showEmpty(els.postLibrary, "Carico post pubblicati...");
    return;
  }

  if (state.postsError) {
    showEmpty(els.postLibrary, state.postsError);
    return;
  }

  const posts = getFilteredPosts();
  visiblePostIds = posts.map((post) => post.id);

  if (!posts.length) {
    showEmpty(els.postLibrary, "Nessun post trovato.");
    return;
  }

  els.postLibrary.innerHTML = posts.map((post) => {
    const selected = state.selectedIds.includes(post.id);
    const queued = isQueued(post.id);
    return `
      <article class="post-card${selected ? " selected" : ""}${queued ? " queued" : ""}">
        <label class="select-box" aria-label="Seleziona post">
          <input type="checkbox" data-action="select-post" data-id="${escapeHtml(post.id)}" ${selected ? "checked" : ""} ${queued ? "disabled" : ""}>
        </label>
        <img class="post-thumb" src="${post.thumbnail || DEFAULT_IMAGE}" alt="">
        <div class="post-body">
          <strong>${escapeHtml(postTitle(post))}</strong>
          <span>${formatDate(post.publishedAt)} | ${escapeHtml(post.sourceLabel || "")}</span>
        </div>
        <div class="post-actions">
          <a class="secondary-link" href="${escapeHtml(post.permalink)}" target="_blank" rel="noreferrer">Apri</a>
          <button class="secondary-button" type="button" data-action="queue-one" data-id="${escapeHtml(post.id)}" ${queued ? "disabled" : ""}>${queued ? "In lista" : "Inserisci"}</button>
        </div>
      </article>
    `;
  }).join("");
}

function renderQueue() {
  if (!state.queue.length) {
    showEmpty(els.queueList, "Inserisci qui i post da sponsorizzare.");
    return;
  }

  els.queueList.innerHTML = state.queue.map((post) => `
    <article class="queue-row">
      <img src="${post.thumbnail || DEFAULT_IMAGE}" alt="">
      <span>
        <strong>${escapeHtml(postTitle(post))}</strong>
        <small>${escapeHtml(post.platform)} | ${formatDate(post.publishedAt)}</small>
      </span>
      <input type="text" data-action="queue-ad-name" data-id="${escapeHtml(post.id)}" value="${escapeHtml(post.adName)}" aria-label="Nome inserzione">
      <button class="ghost-button" type="button" data-action="remove-queue" data-id="${escapeHtml(post.id)}">Rimuovi</button>
    </article>
  `).join("");
}

function renderCampaigns() {
  renderCampaignSelect();

  if (state.loading.campaigns) {
    showEmpty(els.campaignList, "Carico campagne...");
    return;
  }

  if (!state.campaigns.length) {
    showEmpty(els.campaignList, "Nessuna campagna disponibile per questo account.");
    return;
  }

  const query = state.filters.campaign.trim();
  const selected = selectedCampaign();
  const selectedOnly = selected && !isFavoriteCampaign(selected.id) ? [selected] : [];
  const favorites = sortCampaigns(state.campaigns.filter((campaign) => isFavoriteCampaign(campaign.id)));
  const searchResults = query
    ? sortCampaigns(filteredItems(state.campaigns, query, campaignText).filter((campaign) => campaign.id !== selected?.id && !isFavoriteCampaign(campaign.id)))
    : [];

  if (!selected && !favorites.length && !query) {
    showEmpty(els.campaignList, "Scegli una campagna dal menu e fissala con la stella se vuoi ritrovarla in alto.");
    return;
  }

  const emptySearch = query && !searchResults.length
    ? `<div class="empty-state">Nessuna campagna trovata per "${escapeHtml(query)}".</div>`
    : "";

  els.campaignList.innerHTML = `
    ${renderCampaignSection("Campagna selezionata", selectedOnly, "")}
    ${renderCampaignSection("Preferite fissate", favorites, "Nessuna preferita per questo account.")}
    ${query ? renderCampaignSection("Risultati ricerca", searchResults, "") : ""}
    ${emptySearch}
  `;
}

function renderCampaignSelect() {
  if (!els.campaignSelect) return;

  const selected = selectedCampaign();
  const favorites = sortCampaigns(state.campaigns.filter((campaign) => isFavoriteCampaign(campaign.id)));
  const others = sortCampaigns(state.campaigns.filter((campaign) => !isFavoriteCampaign(campaign.id)));
  const favoriteOptions = renderCampaignOptionGroup("Preferite", favorites);
  const otherOptions = renderCampaignOptionGroup(favorites.length ? "Altre campagne" : "Tutte le campagne", others);

  els.campaignSelect.disabled = state.loading.campaigns || !state.campaigns.length;
  els.campaignSelect.innerHTML = state.loading.campaigns
    ? `<option value="">Carico campagne...</option>`
    : `<option value="">Scegli una campagna</option>${favoriteOptions}${otherOptions}`;
  els.campaignSelect.value = state.target.campaignId;

  if (!els.campaignFavoriteBtn) return;
  const selectedIsFavorite = Boolean(selected && isFavoriteCampaign(selected.id));
  els.campaignFavoriteBtn.disabled = !selected || state.loading.campaigns;
  els.campaignFavoriteBtn.classList.toggle("active", selectedIsFavorite);
  els.campaignFavoriteBtn.setAttribute("aria-pressed", selectedIsFavorite ? "true" : "false");
  els.campaignFavoriteBtn.title = selectedIsFavorite ? "Rimuovi dai preferiti" : "Aggiungi ai preferiti";
}

function renderCampaignOptionGroup(label, campaigns) {
  if (!campaigns.length) return "";
  return `
    <optgroup label="${escapeHtml(label)}">
      ${campaigns.map((campaign) => {
        const status = campaign.effective_status || campaign.status || "UNKNOWN";
        const name = campaign.name || campaign.id;
        return `<option value="${escapeHtml(campaign.id)}">${escapeHtml(`${name} - ${statusLabel(status)}`)}</option>`;
      }).join("")}
    </optgroup>
  `;
}

function renderCampaignSection(title, campaigns, emptyLabel) {
  if (!campaigns.length) {
    return emptyLabel ? `<section class="campaign-section"><h3>${escapeHtml(title)}</h3><div class="empty-state compact-empty">${escapeHtml(emptyLabel)}</div></section>` : "";
  }

  return `
    <section class="campaign-section">
      <h3>${escapeHtml(title)}</h3>
      ${campaigns.map((campaign) => {
        const status = campaign.effective_status || campaign.status || "UNKNOWN";
        return `
          <article class="campaign-row${campaign.id === state.target.campaignId ? " selected" : ""}${isStopped(campaign) ? " stopped" : ""}">
            <button class="star-button${isFavoriteCampaign(campaign.id) ? " active" : ""}" type="button" data-action="toggle-favorite" data-id="${escapeHtml(campaign.id)}" aria-label="Preferita">&#9733;</button>
            <button class="campaign-name" type="button" data-action="select-campaign" data-id="${escapeHtml(campaign.id)}">
              <strong>${escapeHtml(campaign.name || campaign.id)}</strong>
              <small>${escapeHtml(campaign.id)} | ${escapeHtml(campaign.objective || "obiettivo n/d")}</small>
            </button>
            <span class="status-badge ${statusClass(status)}">${escapeHtml(statusLabel(status))}</span>
          </article>
        `;
      }).join("")}
    </section>
  `;
}

function renderAdsets() {
  if (!state.target.campaignId) {
    showEmpty(els.adsetList, "Scegli una campagna: il gruppo inserzioni verra selezionato subito dopo.");
    return;
  }

  if (state.loading.adsets) {
    showEmpty(els.adsetList, "Carico gruppi inserzioni...");
    return;
  }

  if (!state.adsets.length) {
    showEmpty(els.adsetList, "Nessun gruppo disponibile per questa campagna.");
    return;
  }

  els.adsetList.innerHTML = state.adsets.map((adset) => {
    const status = adset.effective_status || adset.status || "UNKNOWN";
    return `
      <button class="adset-chip${adset.id === state.target.adsetId ? " selected" : ""}${isStopped(adset) ? " stopped" : ""}" type="button" data-action="select-adset" data-id="${escapeHtml(adset.id)}">
        <strong>${escapeHtml(adset.name || adset.id)}</strong>
        <span class="status-badge ${statusClass(status)}">${escapeHtml(statusLabel(status))}</span>
      </button>
    `;
  }).join("");
}

function renderRules() {
  if (state.loading.rules) {
    showEmpty(els.ruleList, "Carico regole...");
    return;
  }

  const query = state.filters.rule.trim();
  const rules = query ? filteredItems(state.rules, query, ruleText) : state.rules;
  const items = [
    { id: "", name: "Nessuna regola", status: "", description: "Inserisci senza aggiornare regole automatiche." },
    ...rules
  ];

  if (!items.length) {
    showEmpty(els.ruleList, "Nessuna regola disponibile per questo account.");
    return;
  }

  els.ruleList.innerHTML = items.map((rule) => {
    const selected = rule.id === state.target.ruleId;
    const status = rule.status || "UNKNOWN";
    const meta = rule.id ? `${rule.id} | ${statusLabel(status)}` : rule.description;
    return `
      <button class="rule-chip${selected ? " selected" : ""}" type="button" data-action="select-rule" data-id="${escapeHtml(rule.id)}">
        <strong>${escapeHtml(rule.name || rule.id)}</strong>
        <span>${escapeHtml(meta)}</span>
      </button>
    `;
  }).join("");
}

function renderResults() {
  const summary = state.resultSummary;
  els.resultCard.hidden = !summary && !state.results.length;

  if (!summary) {
    els.resultList.innerHTML = state.results.map(renderResultRow).join("");
    return;
  }

  els.resultList.innerHTML = `
    <section class="result-summary">
      <div>
        <span>Post inseriti</span>
        <strong>${summary.inserted}/${summary.total}</strong>
      </div>
      <div>
        <span>Non inseriti</span>
        <strong>${summary.failed}</strong>
      </div>
      <div>
        <span>Stato</span>
        <strong>${escapeHtml(statusLabel(summary.status))}</strong>
      </div>
      <div>
        <span>Account</span>
        <strong>${escapeHtml(summary.accountName)}</strong>
        <small>${escapeHtml(summary.accountId)}</small>
      </div>
    </section>

    <section class="result-destination">
      <div>
        <span>Campagna</span>
        <strong>${escapeHtml(summary.campaignName)}</strong>
        <small>${escapeHtml(summary.campaignId)}</small>
      </div>
      <div>
        <span>Gruppo inserzioni</span>
        <strong>${escapeHtml(summary.adsetName)}</strong>
        <small>${escapeHtml(summary.adsetId)}</small>
      </div>
      <div>
        <span>Regola</span>
        <strong>${escapeHtml(summary.ruleName)}</strong>
        <small>${escapeHtml(summary.ruleId || "Non selezionata")}</small>
      </div>
    </section>

    <section class="result-post-list">
      ${summary.posts.map(renderResultPost).join("")}
    </section>
  `;
}

function renderResultRow(result) {
  const ruleMessage = result.ruleMessage ? `<span>${escapeHtml(result.ruleMessage)}</span>` : "";
  return `
    <article class="result-row ${result.ok ? "ok" : "error"}">
      ${result.ok
        ? `<strong>Creato: ${escapeHtml(result.adName)}</strong><span>Ad ID: ${escapeHtml(result.adId)} | Creative ID: ${escapeHtml(result.creativeId)}</span>${ruleMessage}`
        : `<strong>Errore: ${escapeHtml(result.adName)}</strong><span>${escapeHtml(result.error)}</span>`}
    </article>
  `;
}

function renderResultPost(post) {
  const status = post.ok ? "Inserito" : "Non inserito";
  const detail = post.ok
    ? `Ad ID: ${post.adId || "n/d"}${post.ruleMessage ? ` | ${post.ruleMessage}` : ""}${post.logFile ? ` | Log: ${post.logFile}` : ""}`
    : `${post.error || "Errore non specificato"}${post.logFile ? ` | Log: ${post.logFile}` : ""}`;
  return `
    <article class="result-post-row ${post.ok ? "ok" : "error"}">
      <img src="${post.thumbnail || DEFAULT_IMAGE}" alt="">
      <div>
        <strong>${escapeHtml(post.title)}</strong>
        <small>${escapeHtml(post.platform)} | ${escapeHtml(post.sourceLabel || "fonte n/d")} | ${formatDate(post.publishedAt)}</small>
        <span>${escapeHtml(detail)}</span>
      </div>
      <em>${escapeHtml(status)}</em>
    </article>
  `;
}

function queuePosts(postIds) {
  const postsToAdd = state.publishedPosts
    .filter((post) => postIds.includes(post.id) && !isQueued(post.id))
    .map((post) => ({ ...post, adName: buildAdName(post) }));
  state.queue = [...state.queue, ...postsToAdd];
  state.selectedIds = state.selectedIds.filter((id) => !postIds.includes(id));
  clearResults();
  render();
}

async function createAds() {
  if (!state.queue.length || !state.target.adAccountId || !state.target.adsetId) return;

  const queuedPosts = state.queue.map((post) => ({ ...post }));
  const destination = destinationSnapshot();
  setLoading("creating", true);
  state.results = [];
  state.resultSummary = null;
  render();

  try {
    const payload = {
      adAccountId: state.target.adAccountId,
      status: state.createActive ? "ACTIVE" : "PAUSED",
      ads: state.queue.map((post) => ({
        id: post.id,
        adName: post.adName,
        platform: post.platform,
        sourcePostId: post.sourcePostId,
        adsetId: state.target.adsetId,
        ruleId: state.target.ruleId,
        pageId: post.platform === "Facebook" ? post.sourceAccountId : post.pageId || post.sourcePageId || null,
        instagramAccountId: post.platform === "Instagram" ? post.sourceAccountId : null
      }))
    };
    const result = await api("/api/meta/create-ads", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload)
    });
    state.results = result.data || [];
    state.resultSummary = buildResultSummary(queuedPosts, state.results, destination);
    state.queue = state.queue.filter((post) => !state.results.some((resultItem) => resultItem.ok && resultItem.localId === post.id));
  } catch (error) {
    state.results = queuedPosts.map((post) => ({
      ok: false,
      localId: post.id,
      adName: post.adName,
      platform: post.platform,
      error: error.message,
      logFile: error.logFile || ""
    }));
    state.resultSummary = buildResultSummary(queuedPosts, state.results, destination);
  } finally {
    setLoading("creating", false);
    render();
    els.resultCard.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

async function logoutAuth() {
  try {
    await api("/api/auth/logout", { method: "POST" });
  } catch (error) {
    state.auth.error = error.message;
  }

  resetMetaData();
  await loadAuth();
  await loadConfig();
}

async function saveSetup() {
  const appId = els.setupAppId.value.trim();
  const appSecret = els.setupAppSecret.value.trim();
  const loginConfigId = els.setupLoginConfigId.value.trim();
  if (!appId) {
    els.setupStatus.textContent = "Inserisci l'App ID Meta.";
    return;
  }
  if (!appSecret && !state.auth.hasAppSecret) {
    els.setupStatus.textContent = "Inserisci l'App Secret Meta.";
    return;
  }

  setLoading("setup", true);
  els.setupStatus.textContent = "Salvataggio configurazione...";
  renderSetup();

  try {
    await api("/api/setup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ appId, appSecret, loginConfigId })
    });
    els.setupStatus.textContent = "Configurazione salvata. Ora puoi accedere con Facebook.";
    await loadAuth();
    await loadConfig();
  } catch (error) {
    els.setupStatus.textContent = error.message;
  } finally {
    setLoading("setup", false);
    render();
  }
}

function destinationSnapshot() {
  const account = selectedAccount();
  const campaign = selectedCampaign();
  const adset = selectedAdset();
  const rule = selectedRule();
  return {
    accountName: account?.name || "Account non selezionato",
    accountId: state.target.adAccountId || "",
    campaignName: campaign?.name || "Campagna non selezionata",
    campaignId: state.target.campaignId || "",
    adsetName: adset?.name || "Gruppo non selezionato",
    adsetId: state.target.adsetId || "",
    ruleName: rule?.name || "Nessuna regola",
    ruleId: state.target.ruleId || "",
    status: state.createActive ? "ACTIVE" : "PAUSED"
  };
}

function buildResultSummary(posts, results, destination) {
  const resultByLocalId = new Map(results.map((result) => [result.localId, result]));
  const summaryPosts = posts.map((post) => {
    const result = resultByLocalId.get(post.id);
    return {
      id: post.id,
      title: postTitle(post),
      platform: post.platform,
      sourceLabel: post.sourceLabel,
      publishedAt: post.publishedAt,
      thumbnail: post.thumbnail,
      ok: Boolean(result?.ok),
      adId: result?.adId || "",
      ruleMessage: result?.ruleMessage || "",
      logFile: result?.logFile || "",
      error: result?.error || ""
    };
  });

  return {
    ...destination,
    total: summaryPosts.length,
    inserted: summaryPosts.filter((post) => post.ok).length,
    failed: summaryPosts.filter((post) => !post.ok).length,
    posts: summaryPosts
  };
}

function clearResults() {
  state.results = [];
  state.resultSummary = null;
}

function exportBatch() {
  const payload = {
    destination: {
      ad_account_name: selectedAccount()?.name || null,
      ad_account_id: state.target.adAccountId,
      campaign_name: selectedCampaign()?.name || null,
      campaign_id: state.target.campaignId,
      adset_name: selectedAdset()?.name || null,
      adset_id: state.target.adsetId,
      rule_name: selectedRule()?.name || null,
      rule_id: state.target.ruleId || null
    },
    ads_to_create: state.queue.map((post) => ({
      ad_name: post.adName,
      adset_id: state.target.adsetId,
      platform: post.platform,
      source_post_id: post.platform === "Facebook" ? post.sourcePostId : null,
      instagram_media_id: post.platform === "Instagram" ? post.sourcePostId : null,
      rule_id: state.target.ruleId || null,
      status: state.createActive ? "ACTIVE" : "PAUSED"
    }))
  };
  els.exportOutput.value = JSON.stringify(payload, null, 2);
  els.exportDialog.showModal();
}

function sourceLinkingAvailable() {
  return state.sourcesMode === "login";
}

function sourceLinkKey(source, platform = state.activePlatform) {
  if (!source?.id) return "";
  return `${platform}:${source.id}`;
}

function linkedAccountKeyForSource(source, platform = state.activePlatform) {
  const key = sourceLinkKey(source, platform);
  return key ? state.sourceAccountLinks[key] || "" : "";
}

function hasLinkedSourcesForCurrentAccount(platform = state.activePlatform) {
  if (!sourceLinkingAvailable() || !state.target.accountKey) return false;
  return allSourcesForPlatform(platform).some((source) => linkedAccountKeyForSource(source, platform) === state.target.accountKey);
}

function sourceVisibleForCurrentAccount(source, platform = state.activePlatform) {
  if (!sourceLinkingAvailable()) return true;
  const linkedAccountKey = linkedAccountKeyForSource(source, platform);
  if (linkedAccountKey) return linkedAccountKey === state.target.accountKey;
  return !hasLinkedSourcesForCurrentAccount(platform);
}

function sourceLinkLabel(source) {
  const linkedAccountKey = linkedAccountKeyForSource(source);
  if (!linkedAccountKey) return "Non collegata";
  const account = accountByKey(linkedAccountKey);
  return `Collegata a ${account?.name || linkedAccountKey}`;
}

function allSourcesForPlatform(platform) {
  return platform === "Facebook" ? state.facebookPages : state.instagramAccounts;
}

function allSourcesForActivePlatform() {
  return allSourcesForPlatform(state.activePlatform);
}

function currentSources() {
  return allSourcesForActivePlatform()
    .filter((source) => sourceVisibleForCurrentAccount(source))
    .filter((source) => state.filters.showArchivedSources || !isArchivedSource(source));
}

function ensureSource() {
  const sources = currentSources();
  if (!sources.some((source) => source.id === state.sourceId)) state.sourceId = sources[0]?.id || "";
}

function selectedAccount() {
  return state.adAccounts.find((account) => accountKey(account) === state.target.accountKey)
    || state.adAccounts.find((account) => account.id === state.target.adAccountId);
}

function selectedSource() {
  return currentSources().find((source) => source.id === state.sourceId);
}

function selectedCampaign() {
  return state.campaigns.find((campaign) => campaign.id === state.target.campaignId);
}

function selectedAdset() {
  return state.adsets.find((adset) => adset.id === state.target.adsetId);
}

function selectedRule() {
  return state.rules.find((rule) => rule.id === state.target.ruleId);
}

function preferredCampaign() {
  const favoriteIds = favoriteIdsForAccount();
  return state.campaigns.find((campaign) => favoriteIds.includes(campaign.id) && !isStopped(campaign))
    || state.campaigns.find((campaign) => favoriteIds.includes(campaign.id))
    || null;
}

function preferredActiveItem(items) {
  return items.find((item) => !isStopped(item)) || null;
}

function sortCampaigns(campaigns) {
  return [...campaigns].sort((a, b) => {
    const favoriteDelta = Number(isFavoriteCampaign(b.id)) - Number(isFavoriteCampaign(a.id));
    if (favoriteDelta) return favoriteDelta;
    const stoppedDelta = Number(isStopped(a)) - Number(isStopped(b));
    if (stoppedDelta) return stoppedDelta;
    return String(a.name || "").localeCompare(String(b.name || ""), "it");
  });
}

function selectAccount(account) {
  if (!account) {
    state.target.accountKey = "";
    state.target.adAccountId = "";
    state.accountPickerOpen = true;
    return;
  }
  state.target.accountKey = accountKey(account);
  state.target.adAccountId = account.id;
  state.accountPickerOpen = false;
}

function firstUsableAccount() {
  return state.adAccounts.find((account) => !isArchivedAccount(account)) || state.adAccounts[0] || null;
}

function accountKey(account) {
  return `${account.business?.id || "no-business"}::${account.id}`;
}

function accountByKey(key) {
  return state.adAccounts.find((account) => accountKey(account) === key);
}

function businessNameForAccount(account) {
  return account.business?.name ? `Business Manager: ${account.business.name}` : "Business Manager non indicato";
}

function groupAccountsByBusiness(accounts) {
  const groups = new Map();
  accounts.forEach((account) => {
    const businessId = account.business?.id || "no-business";
    if (!groups.has(businessId)) {
      groups.set(businessId, {
        id: businessId,
        name: businessNameForAccount(account),
        accounts: []
      });
    }
    groups.get(businessId).accounts.push(account);
  });

  return Array.from(groups.values())
    .map((group) => ({
      ...group,
      accounts: group.accounts.sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "it"))
    }))
    .sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "it"));
}

function isArchivedAccount(account) {
  return state.archivedAccounts.includes(accountKey(account));
}

function sourceArchiveKey(source, platform = state.activePlatform) {
  if (!source?.id) return "";
  return `${platform}:${source.id}`;
}

function isArchivedSource(source, platform = state.activePlatform) {
  const key = sourceArchiveKey(source, platform);
  return key ? state.archivedSources.includes(key) : false;
}

async function toggleArchivedSource(sourceId) {
  const source = allSourcesForActivePlatform().find((item) => item.id === sourceId);
  if (!source) return;

  const key = sourceArchiveKey(source);
  const archived = new Set(state.archivedSources);
  if (archived.has(key)) archived.delete(key);
  else archived.add(key);
  state.archivedSources = Array.from(archived);
  saveArchivedSources();

  if (sourceId === state.sourceId && archived.has(key) && !state.filters.showArchivedSources) {
    state.sourceId = "";
    state.selectedIds = [];
    await loadPosts();
    return;
  }

  ensureSource();
  render();
}

function toggleArchivedAccount(key) {
  const archived = new Set(state.archivedAccounts);
  if (archived.has(key)) archived.delete(key);
  else archived.add(key);
  state.archivedAccounts = Array.from(archived);
  saveArchivedAccounts();

  if (key === state.target.accountKey && archived.has(key)) {
    const replacement = firstUsableAccount();
    selectAccount(replacement);
    state.target.campaignId = "";
    state.target.adsetId = "";
    state.target.ruleId = "";
    state.queue = [];
    loadAccountWorkspace();
    return;
  }

  render();
}

function getFilteredPosts() {
  const search = state.filters.posts.trim().toLowerCase();
  return state.publishedPosts.filter((post) => {
    const haystack = `${post.adName} ${post.caption} ${post.sourcePostId} ${post.permalink} ${post.sourceLabel}`.toLowerCase();
    return !search || haystack.includes(search);
  });
}

function filteredItems(items, search, textFor) {
  const needle = search.trim().toLowerCase();
  if (!needle) return items;
  return items.filter((item) => textFor(item).toLowerCase().includes(needle));
}

function accountText(account) {
  return `${account.name} ${account.id} ${account.currency || ""} ${account.timezone_name || ""} ${account.business?.name || ""}`;
}

function campaignText(campaign) {
  return `${campaign.name} ${campaign.id} ${campaign.effective_status || ""} ${campaign.status || ""} ${campaign.objective || ""}`;
}

function ruleText(rule) {
  return `${rule.name} ${rule.id} ${rule.status || ""}`;
}

function isQueued(postId) {
  return state.queue.some((post) => post.id === postId);
}

function isStopped(item) {
  const status = String(item.effective_status || item.status || "").toUpperCase();
  return ["PAUSED", "ARCHIVED", "DELETED", "DISAPPROVED", "INACTIVE"].includes(status);
}

function statusClass(status) {
  const normalized = String(status || "").toUpperCase();
  if (["ACTIVE", "ENABLED"].includes(normalized)) return "active";
  if (["PAUSED", "INACTIVE"].includes(normalized)) return "paused";
  if (["ARCHIVED", "DELETED", "DISAPPROVED"].includes(normalized)) return "stopped";
  return "neutral";
}

function statusLabel(status) {
  const normalized = String(status || "").toUpperCase();
  if (normalized === "ACTIVE") return "Attiva";
  if (normalized === "ENABLED") return "Abilitata";
  if (normalized === "PAUSED") return "Ferma";
  if (normalized === "INACTIVE") return "Inattiva";
  if (normalized === "ARCHIVED") return "Archiviata";
  if (normalized === "DELETED") return "Eliminata";
  if (normalized === "DISAPPROVED") return "Non approvata";
  return normalized || "Stato n/d";
}

function postTitle(post) {
  const clean = (post.caption || "").replace(/\s+/g, " ").trim();
  return clean ? clean.slice(0, 54) : post.adName;
}

function buildAdName(post) {
  return state.target.adNamePattern
    .replaceAll("{platform}", post.platform)
    .replaceAll("{post}", postTitle(post) || post.sourcePostId)
    .replaceAll("{id}", post.sourcePostId);
}

function favoriteIdsForAccount(accountId = state.target.accountKey || state.target.adAccountId) {
  return state.favoriteCampaigns[accountId] || [];
}

function isFavoriteCampaign(campaignId) {
  return favoriteIdsForAccount().includes(campaignId);
}

function toggleFavoriteCampaign(campaignId) {
  const accountId = state.target.accountKey || state.target.adAccountId;
  if (!accountId) return;
  const favorites = new Set(favoriteIdsForAccount(accountId));
  if (favorites.has(campaignId)) favorites.delete(campaignId);
  else favorites.add(campaignId);
  state.favoriteCampaigns = {
    ...state.favoriteCampaigns,
    [accountId]: Array.from(favorites)
  };
  saveFavoriteCampaigns();
  render();
}

async function saveSourceAccountLink() {
  const source = selectedSource();
  const targetAccountKey = els.sourceAccountSelect?.value || "";
  if (!source || !targetAccountKey) return;

  const key = sourceLinkKey(source);
  state.sourceAccountLinks = {
    ...state.sourceAccountLinks,
    [key]: targetAccountKey
  };
  saveSourceAccountLinks();

  if (targetAccountKey !== state.target.accountKey) {
    const targetAccount = accountByKey(targetAccountKey);
    if (!targetAccount) {
      render();
      return;
    }

    const sourceId = source.id;
    selectAccount(targetAccount);
    state.target.campaignId = "";
    state.target.adsetId = "";
    state.target.ruleId = "";
    state.filters.campaign = "";
    state.filters.rule = "";
    await loadAccountWorkspace();

    if (currentSources().some((item) => item.id === sourceId)) {
      state.sourceId = sourceId;
      await loadPosts();
    }
    return;
  }

  ensureSource();
  render();
}

function clearSourceAccountLink() {
  const source = selectedSource();
  const key = sourceLinkKey(source);
  if (!key || !state.sourceAccountLinks[key]) return;

  const links = { ...state.sourceAccountLinks };
  delete links[key];
  state.sourceAccountLinks = links;
  saveSourceAccountLinks();
  render();
}

function loadFavoriteCampaigns() {
  try {
    return JSON.parse(localStorage.getItem(FAVORITES_KEY) || "{}");
  } catch {
    return {};
  }
}

function saveFavoriteCampaigns() {
  localStorage.setItem(FAVORITES_KEY, JSON.stringify(state.favoriteCampaigns));
}

function loadArchivedAccounts() {
  try {
    return JSON.parse(localStorage.getItem(ARCHIVED_ACCOUNTS_KEY) || "[]");
  } catch {
    return [];
  }
}

function saveArchivedAccounts() {
  localStorage.setItem(ARCHIVED_ACCOUNTS_KEY, JSON.stringify(state.archivedAccounts));
}

function loadArchivedSources() {
  try {
    return JSON.parse(localStorage.getItem(ARCHIVED_SOURCES_KEY) || "[]");
  } catch {
    return [];
  }
}

function saveArchivedSources() {
  localStorage.setItem(ARCHIVED_SOURCES_KEY, JSON.stringify(state.archivedSources));
}

function loadSourceAccountLinks() {
  try {
    return JSON.parse(localStorage.getItem(SOURCE_LINKS_KEY) || "{}");
  } catch {
    return {};
  }
}

function saveSourceAccountLinks() {
  localStorage.setItem(SOURCE_LINKS_KEY, JSON.stringify(state.sourceAccountLinks));
}

function formatDate(value) {
  if (!value) return "data non importata";
  return new Intl.DateTimeFormat("it-IT", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function showEmpty(container, message) {
  container.innerHTML = `<div class="empty-state">${escapeHtml(message)}</div>`;
}

function setLoading(key, value) {
  state.loading[key] = value;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

els.accountSearch.addEventListener("input", () => {
  state.filters.account = els.accountSearch.value;
  if (state.filters.account.trim()) state.accountPickerOpen = true;
  render();
});

els.campaignSearch.addEventListener("input", () => {
  state.filters.campaign = els.campaignSearch.value;
  render();
});

els.campaignSelect.addEventListener("change", async () => {
  if (els.campaignSelect.value === state.target.campaignId) return;
  state.target.campaignId = els.campaignSelect.value;
  state.target.adsetId = "";
  clearResults();
  await loadAdsets();
});

els.campaignFavoriteBtn.addEventListener("click", () => {
  if (!state.target.campaignId) return;
  toggleFavoriteCampaign(state.target.campaignId);
});

els.ruleSearch.addEventListener("input", () => {
  state.filters.rule = els.ruleSearch.value;
  render();
});

els.searchInput.addEventListener("input", () => {
  state.filters.posts = els.searchInput.value;
  render();
});

els.showArchivedAccounts.addEventListener("change", () => {
  state.filters.showArchivedAccounts = els.showArchivedAccounts.checked;
  if (state.filters.showArchivedAccounts) state.accountPickerOpen = true;
  render();
});

els.showArchivedSources.addEventListener("change", async () => {
  state.filters.showArchivedSources = els.showArchivedSources.checked;
  state.sourceId = "";
  state.selectedIds = [];
  await loadPosts();
});

els.platformSelect.addEventListener("change", async () => {
  if (els.platformSelect.value === state.activePlatform) return;
  state.activePlatform = els.platformSelect.value;
  state.sourceId = "";
  state.selectedIds = [];
  await loadPosts();
});

els.adNamePattern.addEventListener("input", () => {
  state.target.adNamePattern = els.adNamePattern.value.trim() || "ADV - {platform} - {post}";
  renderSummary();
});

els.adNamePattern.addEventListener("change", () => {
  state.target.adNamePattern = els.adNamePattern.value.trim() || "ADV - {platform} - {post}";
  state.queue = state.queue.map((post) => ({ ...post, adName: buildAdName(post) }));
  render();
});

els.activeStatusCheckbox.addEventListener("change", () => {
  state.createActive = els.activeStatusCheckbox.checked;
  clearResults();
  renderSummary();
  renderResults();
});

els.accountList.addEventListener("click", async (event) => {
  const openPicker = event.target.closest("[data-action='open-account-picker']");
  if (openPicker) {
    state.accountPickerOpen = true;
    state.filters.account = "";
    render();
    return;
  }

  const archive = event.target.closest("[data-action='toggle-account-archive']");
  if (archive) {
    toggleArchivedAccount(archive.dataset.key);
    return;
  }

  const button = event.target.closest("[data-action='select-account']");
  if (!button) return;
  if (button.dataset.key === state.target.accountKey) {
    state.accountPickerOpen = false;
    state.filters.account = "";
    render();
    return;
  }
  const account = accountByKey(button.dataset.key);
  selectAccount(account);
  state.target.campaignId = "";
  state.target.adsetId = "";
  state.target.ruleId = "";
  state.filters.campaign = "";
  state.filters.rule = "";
  await loadAccountWorkspace();
});

els.sourceList.addEventListener("click", async (event) => {
  const archive = event.target.closest("[data-action='toggle-source-archive']");
  if (archive) {
    await toggleArchivedSource(archive.dataset.id);
    return;
  }

  const button = event.target.closest("[data-action='select-source']");
  if (!button || button.dataset.id === state.sourceId) return;
  state.sourceId = button.dataset.id;
  state.selectedIds = [];
  await loadPosts();
});

els.saveSourceLinkBtn.addEventListener("click", saveSourceAccountLink);
els.clearSourceLinkBtn.addEventListener("click", clearSourceAccountLink);

els.postLibrary.addEventListener("click", (event) => {
  const target = event.target.closest("[data-action]");
  if (!target) return;
  if (target.dataset.action === "select-post") {
    if (target.checked && !state.selectedIds.includes(target.dataset.id)) state.selectedIds.push(target.dataset.id);
    if (!target.checked) state.selectedIds = state.selectedIds.filter((id) => id !== target.dataset.id);
    render();
  }
  if (target.dataset.action === "queue-one") queuePosts([target.dataset.id]);
});

els.queueList.addEventListener("click", (event) => {
  const button = event.target.closest("[data-action='remove-queue']");
  if (!button) return;
  state.queue = state.queue.filter((post) => post.id !== button.dataset.id);
  clearResults();
  render();
});

els.queueList.addEventListener("input", (event) => {
  const input = event.target.closest("[data-action='queue-ad-name']");
  if (!input) return;
  state.queue = state.queue.map((post) => post.id === input.dataset.id ? { ...post, adName: input.value.trim() } : post);
  clearResults();
  renderResults();
});

els.campaignList.addEventListener("click", async (event) => {
  const favorite = event.target.closest("[data-action='toggle-favorite']");
  if (favorite) {
    toggleFavoriteCampaign(favorite.dataset.id);
    return;
  }

  const campaign = event.target.closest("[data-action='select-campaign']");
  if (!campaign || campaign.dataset.id === state.target.campaignId) return;
  state.target.campaignId = campaign.dataset.id;
  state.target.adsetId = "";
  clearResults();
  await loadAdsets();
});

els.adsetList.addEventListener("click", (event) => {
  const adset = event.target.closest("[data-action='select-adset']");
  if (!adset) return;
  state.target.adsetId = adset.dataset.id;
  clearResults();
  render();
});

els.ruleList.addEventListener("click", (event) => {
  const rule = event.target.closest("[data-action='select-rule']");
  if (!rule) return;
  state.target.ruleId = rule.dataset.id;
  clearResults();
  render();
});

document.querySelector("#refreshTargetBtn").addEventListener("click", loadConfig);
document.querySelector("#queueSelectedBtn").addEventListener("click", () => queuePosts(state.selectedIds));
document.querySelector("#selectVisibleBtn").addEventListener("click", () => {
  state.selectedIds = visiblePostIds.filter((id) => !isQueued(id));
  render();
});
document.querySelector("#clearQueueBtn").addEventListener("click", () => {
  state.queue = [];
  state.selectedIds = [];
  clearResults();
  render();
});
document.querySelector("#renameQueueBtn").addEventListener("click", () => {
  state.queue = state.queue.map((post) => ({ ...post, adName: buildAdName(post) }));
  clearResults();
  render();
});
document.querySelector("#exportBtn").addEventListener("click", exportBatch);
document.querySelector("#copyExportBtn").addEventListener("click", async () => navigator.clipboard.writeText(els.exportOutput.value));
els.logoutBtn.addEventListener("click", logoutAuth);
els.saveSetupBtn.addEventListener("click", saveSetup);
els.createAdsBtn.addEventListener("click", createAds);
els.createAdsBtnBottom.addEventListener("click", createAds);

async function init() {
  render();
  await loadAuth();
  await loadConfig();

  if (window.location.search.includes("login=ok")) {
    window.history.replaceState({}, "", window.location.pathname);
  }
}

init();

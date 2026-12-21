/**
 * "Dokončit v SISu": exact deep links into SIS for everything that has no own screen (yet).
 * Session pages go through `index.php?sso?ret=…` (the format of SIS's own login link) so the browser signs in with one tap via CAS.
 * Public pages link directly. Pure (safe for client components).
 */
export const SIS_VERIFICATION = "SIS vyžaduje ověření člověkem a nepovolil aplikaci automatický přístup.";
export const SIS_WEB = "https://is.cuni.cz/studium/";

export function sisDeepLink(path: string, params: Record<string, string | number | undefined> = {}, opts: { public?: boolean } = {}) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") q.set(k, String(v));
  const rel = `${path.replace(/^\//, "")}${q.size ? `?${q}` : ""}`;
  if (opts.public) return SIS_WEB + rel;
  // SIS's own login links have exactly this shape: index.php?sso?ret=<path>
  return `${SIS_WEB}index.php?sso?ret=${encodeURIComponent(rel)}`;
}

export const sisLinks = {
  home: () => sisDeepLink("index.php"),
  myTerms: () => sisDeepLink("term_st2/index.php", { do: "zapsane" }),
  availableTerms: (code?: string) => sisDeepLink("term_st2/index.php", { do: "zapsat", ...(code ? { typ: "msel", pov_vybrany: code } : { typ: "mnp" }), btn_hledat: "Hledat" }),
  termDetail: (ztid: string, registered = false) => sisDeepLink("term_st2/index.php", { do: registered ? "zapsane" : "zapsat", sub: "detail", ztid }),
  results: () => sisDeepLink("zkous_st/index.php", { do: "prehled" }),
  plan: () => sisDeepLink("zkous_st/index.php", { do: "studijni_plan" }),
  planProgress: () => sisDeepLink("zkous_st/index.php", { do: "prehled_plneni_planu" }),
  checks: () => sisDeepLink("zkous_st/index.php", { do: "kontroly" }),
  enrolled: () => sisDeepLink("predm_st2/index.php", { do: "zapsane" }),
  enrolPlan: () => sisDeepLink("predm_st2/index.php", { do: "zapis_plan" }),
  enrolTickets: () => sisDeepLink("rozvrhng/redir.php", { redir: "rozvrh_zapis" }),
  waitingList: () => sisDeepLink("predm_st2/index.php", { do: "ceka" }),
  enrolCheck: () => sisDeepLink("predm_st2/index.php", { do: "kontrola" }),
  schedule: () => sisDeepLink("rozvrhng/roz_muj_macro.php"),
  ticket: (gl: string) => sisDeepLink("rozvrhng/roz_predmet_gl.php", { gl }),
  course: (code: string) => sisDeepLink("predmety/index.php", { do: "predmet", kod: code }, { public: true }),
  courseBoard: (code: string) => sisDeepLink("nastenka/redir.php", { kod: code }),
  interim: () => sisDeepLink("grupicek/index.php"),
  szz: () => sisDeepLink("szz_st/index.php", { do: "zkousky" }),
  theses: () => sisDeepLink("dipl_st/index.php", { do: "main" }),
  survey: () => sisDeepLink("anketa/index.php", { do: "predmety" }),
  harmonogram: () => sisDeepLink("harmonogram/index.php", { do: "filtr" }, { public: true }),
  exports: () => sisDeepLink("harmonogram/index.php", { do: "exporty" }),
  personal: () => sisDeepLink("omne/index.php"),
  requests: () => sisDeepLink("prezkumy_st/index.php", { do: "zadost" }),
  newRequest: () => sisDeepLink("prezkumy_st/index.php", { do: "zadost", sub: "xedit", n: "new" }),
  fees: () => sisDeepLink("prezkumy_st/index.php", { do: "poplatky" }),
  stipends: () => sisDeepLink("wstip_st/index.php", { do: "stip" }),
  documents: () => sisDeepLink("stev_tisky/index.php", { do: "prehled" }),
  board: () => sisDeepLink("nastenka/index.php", { do: "s_index" }),
  passedPdf: () => sisDeepLink("zkous_st/redir.php", { redir: "pdf_vyspl" }),
  enrolSheet: () => sisDeepLink("omne/show_pdf_evid.php"),
  notifications: () => sisDeepLink("notify_archive.php"),
};

export type MoreItem = { label: string; hint?: string; href: string; external?: boolean };
export type MoreGroup = { title: string; items: MoreItem[] };

/** Everything without its own screen, grouped like SIS. Shrinks as screens are added. */
export const MORE_GROUPS: MoreGroup[] = [
  {
    title: "Výuka",
    items: [
      { label: "Vyplnění ankety", hint: "Učitelské ankety a výsledky", href: sisLinks.survey() },
      { label: "Témata prací", hint: "Výběr a přihlášení na téma", href: sisLinks.theses() },
      { label: "Státní závěrečné zkoušky", hint: "Registrace na termín SZZ", href: sisLinks.szz() },
      { label: "Zápis na rozvrhové lístky", href: sisLinks.enrolTickets() },
      { label: "Čekací listina", href: sisLinks.waitingList() },
      { label: "Kontroly studijních povinností", href: sisLinks.checks() },
    ],
  },
  {
    title: "Rozvrh a pomůcky",
    items: [
      { label: "Rozvrh v SISu", hint: "Rozvrhy učeben, vyučujících, ročníků", href: sisLinks.schedule() },
      { label: "Evidence mobilit", href: sisDeepLink("staze_uc/index.php", { do: "seznam" }) },
      { label: "Komise", href: sisDeepLink("komise/index.php", { do: "prehled" }) },
      { label: "Pozvánky na SZZ a obhajoby", href: sisDeepLink("szz/index.php", { do: "seznam" }, { public: true }) },
      { label: "Přihlašování stáží", href: "https://is.cuni.cz/webapps/staze/", external: true },
    ],
  },
  {
    title: "Ostatní",
    items: [
      { label: "Nová žádost na studijní oddělení", href: sisLinks.newRequest() },
      { label: "Osobní údaje a nastavení", href: sisLinks.personal() },
      { label: "Hledání osob", href: sisDeepLink("kdojekdo/index.php") },
      { label: "Souborový manažer", hint: "Soubory učitelů", href: sisDeepLink("soub_mana/index.php", { do: "ucitele" }) },
      { label: "Nástěnka", href: sisLinks.board() },
      { label: "Promoce", href: sisDeepLink("promoce/index.php", { do: "promoce_termin" }) },
      { label: "Ubytovací a sociální stipendia", href: sisDeepLink("stipendia/index.php") },
      { label: "Notifikace SIS", href: sisLinks.notifications() },
      { label: "Export kalendářů (iCal)", href: sisLinks.exports() },
    ],
  },
  {
    title: "Mimo SIS",
    items: [
      { label: "Moodle", href: "https://dl.cuni.cz/", external: true },
      { label: "Centrální katalog UK", href: "https://ckis.cuni.cz/", external: true },
      { label: "Portál elektronických zdrojů", href: "https://ezdroje.cuni.cz/", external: true },
      { label: "UKAŽ", href: "https://ukaz.cuni.cz/", external: true },
      { label: "E-diplom", href: "https://diploma.cuni.cz/", external: true },
      { label: "UK Point", href: "https://ukpoint.cuni.cz/", external: true },
      { label: "4EU+", href: "https://4euplus.eu/", external: true },
      { label: "Vyhledávání loginů", hint: "Otevři jen v prohlížeči", href: "https://ldap.cuni.cz/", external: true },
    ],
  },
];

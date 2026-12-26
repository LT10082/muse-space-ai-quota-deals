import { useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshStatusLine, SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";

const FIELDS = actionFields<typeof Actions>();

type Deal = ApiResponse<typeof api, "listDeals">["deals"][number];
type View = "today" | "heavy" | "expiring" | "permanent" | "claimed" | "favorite" | "all";
type Category = Deal["category"] | "all";

const KIND_LABEL: Record<Deal["kind"], string> = {
  permanent: "永久免费",
  new_user: "新用户赠额",
  limited: "限时活动",
};

const CATEGORY_LABEL: Record<Deal["category"], string> = {
  text: "文本API",
  image: "生图",
  video: "生视频",
  audio: "语音",
  platform: "聚合平台",
  other: "其他",
};

function shanghaiDate(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

function daysUntil(date: string, today: string): number {
  const ms = Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`);
  return Math.round(ms / 86400000);
}

function isExpired(deal: Deal, today: string): boolean {
  return deal.expiresAt !== null && daysUntil(deal.expiresAt, today) < 0;
}

export function App() {
  const queryClient = useQueryClient();
  const [view, setView] = useState<View>("today");
  const [category, setCategory] = useState<Category>("all");
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Deal | null>(null);

  const dealsQuery = useQuery({
    queryKey: ["deals"],
    queryFn: () => api.listDeals({}),
  });
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["deals"] });

  const refresh = useMutation({
    mutationFn: () => api.refreshDeals({}),
    onSuccess: (result) =>
      setNotice(
        result.added > 0
          ? `情报更新了，新增 ${result.added} 条，一共 ${result.total} 条`
          : `情报已是最新，一共 ${result.total} 条`,
      ),
    onError: () => {},
    onSettled: invalidate,
  });

  const toggleClaimed = useMutation({
    mutationFn: (deal: Deal) => api.toggleClaimed({ id: deal.id, claimed: !deal.claimed }),
    onSuccess: (_result, deal) =>
      setNotice(deal.claimed ? `已取消「${deal.platform}」的已领取` : `「${deal.platform}」标记为已领取，薅到手了`),
    onError: () => setNotice("没标记上，再点一次试试"),
    onSettled: invalidate,
  });

  const toggleFavorite = useMutation({
    mutationFn: (deal: Deal) => api.toggleFavorite({ id: deal.id, favorite: !deal.favorite }),
    onSuccess: (_result, deal) =>
      setNotice(deal.favorite ? `已取消收藏「${deal.platform}」` : `「${deal.platform}」收藏好了，蹲着慢慢薅`),
    onError: () => setNotice("没收藏上，再点一次试试"),
    onSettled: invalidate,
  });

  const deleteDeal = useMutation({
    mutationFn: (deal: Deal) => api.deleteDeal({ id: deal.id }),
    onSuccess: (_result, deal) => setNotice(`已删掉「${deal.platform}」这条记录`),
    onError: () => setNotice("没删掉，再试一次"),
    onSettled: invalidate,
  });

  const data = dealsQuery.data;
  const deals = useMemo(() => data?.deals ?? [], [data]);
  const today = data?.today ?? shanghaiDate(new Date().toISOString());

  const counts = useMemo(() => {
    const live = deals.filter((d) => !isExpired(d, today));
    return {
      today: live.filter((d) => shanghaiDate(d.firstSeenAt) === today).length,
      heavy: live.filter((d) => d.valueScore >= 4).length,
      expiring: live.filter(
        (d) => d.expiresAt !== null && daysUntil(d.expiresAt, today) <= 3,
      ).length,
      permanent: live.filter((d) => d.kind === "permanent").length,
      claimed: deals.filter((d) => d.claimed).length,
      favorite: deals.filter((d) => d.favorite).length,
      all: deals.length,
    };
  }, [deals, today]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const inView = (d: Deal): boolean => {
      switch (view) {
        case "today":
          return !isExpired(d, today) && shanghaiDate(d.firstSeenAt) === today;
        case "heavy":
          return !isExpired(d, today) && d.valueScore >= 4;
        case "expiring":
          return (
            d.expiresAt !== null &&
            daysUntil(d.expiresAt, today) >= 0 &&
            daysUntil(d.expiresAt, today) <= 3
          );
        case "permanent":
          return !isExpired(d, today) && d.kind === "permanent";
        case "claimed":
          return d.claimed;
        case "favorite":
          return d.favorite;
        case "all":
          return true;
      }
    };
    const list = deals.filter(
      (d) =>
        inView(d) &&
        (category === "all" || d.category === category) &&
        (!q ||
          `${d.platform} ${d.title} ${d.quota} ${d.detail}`.toLowerCase().includes(q)),
    );
    if (view === "heavy") list.sort((a, b) => b.valueScore - a.valueScore);
    if (view === "expiring")
      list.sort((a, b) => (a.expiresAt ?? "").localeCompare(b.expiresAt ?? ""));
    return list;
  }, [deals, view, category, query, today]);

  const todayDate = new Date(`${today}T12:00:00Z`);
  const dateLine = `${todayDate.getUTCMonth() + 1}月${todayDate.getUTCDate()}日 · 星期${"日一二三四五六"[todayDate.getUTCDay()]}`;

  const viewCards: { key: View; label: string; sub: string; count: number }[] = [
    { key: "today", label: "今日新增", sub: "今天刚搜到的", count: counts.today },
    { key: "heavy", label: "重磅福利", sub: "力度大优先薅", count: counts.heavy },
    { key: "expiring", label: "即将过期", sub: "3 天内截止", count: counts.expiring },
    { key: "permanent", label: "永久免费", sub: "长期有效不急", count: counts.permanent },
    { key: "claimed", label: "已领取", sub: "薅到手的记录", count: counts.claimed },
    { key: "favorite", label: "我的收藏", sub: "蹲着慢慢薅", count: counts.favorite },
  ];

  const viewTitle =
    view === "all" ? "全部情报" : (viewCards.find((c) => c.key === view)?.label ?? "");

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <main className="mx-auto w-full max-w-3xl px-4 pb-10">
        {/* 头图区 */}
        <header className="pt-6">
          <p className="text-sm text-[var(--dim)]">{dateLine}</p>
          <h1 className="font-display mt-1 text-5xl font-black tracking-tight">
            今日羊毛
            <span className="ml-2 align-middle text-2xl font-bold text-[var(--accent)]">新增</span>
          </h1>
          <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-3xl font-bold text-[var(--accent)]">
                {counts.today} <span className="text-lg">条</span>
              </p>
              {counts.expiring > 0 ? (
                <button
                  type="button"
                  onClick={() => setView("expiring")}
                  className="mt-1 text-left text-sm font-medium text-[var(--gold)] underline decoration-dotted underline-offset-4"
                >
                  {counts.expiring} 条 3 天内就过期，先去「即将过期」专区领
                </button>
              ) : (
                <p className="mt-1 text-sm text-[var(--dim)]">AI 免费额度情报，每天自动搜集更新</p>
              )}
              <RefreshStatusLine
                status={data?.status}
                mutation={refresh}
                locale="zh-CN"
                className="mt-1 text-xs text-[var(--dim)]"
                text={{
                  refreshing: "正在联网搜集最新情报…",
                  updated: "情报更新于 {time}",
                  lastUpdated: "情报更新于 {time}",
                  failed: "这次刷新没成功，先看已有的情报",
                  slow: "搜集有点慢，可以先看已有的情报",
                }}
              />
            </div>
            <button
              type="button"
              onClick={() => refresh.mutate()}
              disabled={refresh.isPending}
              className="rounded-full bg-[var(--accent)] px-5 py-3 text-base font-bold text-[var(--on-accent)] shadow-sm disabled:opacity-60"
            >
              {refresh.isPending ? "搜集中…" : "刷新今日情报"}
            </button>
          </div>
        </header>

        {/* 搜索 + 记一条 */}
        <div className="mt-5 flex gap-2">
          <label className="sr-only" htmlFor="deal-search">
            搜平台、产品、福利
          </label>
          <input
            id="deal-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜平台、产品、福利"
            className="min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-base outline-none placeholder:text-[var(--dim)] focus:border-[var(--accent)]"
          />
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
            className="shrink-0 rounded-full border border-dashed border-[var(--accent)] px-4 py-3 font-bold text-[var(--accent)]"
          >
            + 记一条
          </button>
        </div>

        {notice && (
          <p role="status" className="mt-3 text-sm font-medium text-[var(--green)]">
            {notice}
          </p>
        )}

        {/* 分类卡 */}
        <nav aria-label="福利分类" className="mt-5 grid grid-cols-3 gap-2">
          {viewCards.map((card) => {
            const active = view === card.key;
            return (
              <button
                key={card.key}
                type="button"
                aria-pressed={active}
                onClick={() => setView(card.key)}
                className={`rounded-2xl px-3 py-3 text-left ${
                  active
                    ? "bg-[var(--accent)] text-[var(--on-accent)]"
                    : "bg-[var(--surface)] text-[var(--text)]"
                }`}
              >
                <span className="flex items-baseline justify-between gap-1">
                  <span className="text-base font-bold">{card.label}</span>
                  <span
                    className={`text-lg font-black ${active ? "" : "text-[var(--accent)]"}`}
                  >
                    {card.count}
                  </span>
                </span>
                <span
                  className={`mt-0.5 block text-xs ${active ? "opacity-85" : "text-[var(--dim)]"}`}
                >
                  {card.sub}
                </span>
              </button>
            );
          })}
        </nav>

        {/* 类型筛选 */}
        <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="按类型筛选">
          {(["all", "text", "image", "video", "audio", "platform", "other"] as Category[]).map(
            (c) => (
              <button
                key={c}
                type="button"
                aria-pressed={category === c}
                onClick={() => setCategory(c)}
                className={`rounded-full px-4 py-2 text-sm font-medium ${
                  category === c
                    ? "bg-[var(--text)] text-[var(--bg)]"
                    : "bg-[var(--surface)] text-[var(--text)]"
                }`}
              >
                {c === "all" ? "全部" : CATEGORY_LABEL[c]}
              </button>
            ),
          )}
          <button
            type="button"
            aria-pressed={view === "all"}
            onClick={() => setView("all")}
            className={`rounded-full px-4 py-2 text-sm font-medium ${
              view === "all"
                ? "bg-[var(--text)] text-[var(--bg)]"
                : "bg-[var(--surface)] text-[var(--text)]"
            }`}
          >
            全部情报 {counts.all}
          </button>
        </div>

        {/* 列表 */}
        <h2 className="font-display mt-7 text-2xl font-black">
          {viewTitle} <span className="text-lg font-bold text-[var(--dim)]">{visible.length} 条</span>
        </h2>

        {dealsQuery.isPending && (
          <p className="mt-6 text-[var(--dim)]">正在翻情报本…</p>
        )}
        {dealsQuery.error && (
          <div className="mt-6 rounded-2xl bg-[var(--surface)] p-5">
            <p className="font-medium">情报本没打开</p>
            <button
              type="button"
              onClick={() => dealsQuery.refetch()}
              className="mt-3 rounded-full bg-[var(--accent)] px-4 py-2 font-bold text-[var(--on-accent)]"
            >
              再试一次
            </button>
          </div>
        )}
        {data && deals.length === 0 && (
          <div className="mt-6 rounded-2xl bg-[var(--surface)] p-6 text-center">
            <p className="font-display text-xl font-bold">情报本还是空的</p>
            <p className="mt-2 text-sm text-[var(--dim)]">
              点「刷新今日情报」，我去联网搜一圈 AI 免费额度回来。
            </p>
            <button
              type="button"
              onClick={() => refresh.mutate()}
              disabled={refresh.isPending}
              className="mt-4 rounded-full bg-[var(--accent)] px-5 py-3 font-bold text-[var(--on-accent)] disabled:opacity-60"
            >
              {refresh.isPending ? "搜集中…" : "刷新今日情报"}
            </button>
          </div>
        )}
        {data && deals.length > 0 && visible.length === 0 && (
          <div className="mt-6 rounded-2xl bg-[var(--surface)] p-6 text-center">
            <p className="font-medium">{emptyText(view, query)}</p>
            {view === "today" && !query && (
              <button
                type="button"
                onClick={() => setView("all")}
                className="mt-3 rounded-full bg-[var(--surface-alt)] px-4 py-2 font-bold"
              >
                看全部情报
              </button>
            )}
          </div>
        )}

        <ul className="mt-4 space-y-3">
          {visible.map((deal) => (
            <DealCard
              key={deal.id}
              deal={deal}
              today={today}
              onClaim={() => toggleClaimed.mutate(deal)}
              onFavorite={() => toggleFavorite.mutate(deal)}
              onEdit={() => {
                setEditing(deal);
                setFormOpen(true);
              }}
              onDelete={() => deleteDeal.mutate(deal)}
            />
          ))}
        </ul>

        <p className="mt-8 text-center text-xs text-[var(--dim)]">
          情报来自公开搜索整理，额度与条件以各平台官方页面为准，领取前点开来源核对一眼。
        </p>
      </main>

      {formOpen && (
        <DealForm
          editing={editing}
          onClose={() => setFormOpen(false)}
          onSaved={(message) => {
            setFormOpen(false);
            setNotice(message);
            invalidate();
          }}
        />
      )}
    </div>
  );
}

function emptyText(view: View, query: string): string {
  if (query.trim()) return `没搜到「${query.trim()}」相关的福利`;
  switch (view) {
    case "today":
      return "今天还没搜到新的，点「刷新今日情报」再搜一圈";
    case "heavy":
      return "暂时没有重磅福利";
    case "expiring":
      return "没有快过期的，可以慢慢薅";
    case "permanent":
      return "暂时没有永久免费的情报";
    case "claimed":
      return "还没标记过已领取，薅到手了就点一下";
    case "favorite":
      return "还没收藏，看到想蹲的就点星星";
    case "all":
      return "这里是空的";
  }
}

function DealCard({
  deal,
  today,
  onClaim,
  onFavorite,
  onEdit,
  onDelete,
}: {
  deal: Deal;
  today: string;
  onClaim: () => void;
  onFavorite: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const expired = isExpired(deal, today);
  const left = deal.expiresAt ? daysUntil(deal.expiresAt, today) : null;
  const kindColor =
    deal.kind === "permanent"
      ? "bg-[var(--green)]"
      : deal.kind === "limited"
        ? "bg-[var(--gold)]"
        : "bg-[var(--accent)]";

  return (
    <li
      className={`rounded-2xl bg-[var(--surface)] p-4 shadow-sm ${expired ? "opacity-60" : ""}`}
    >
      <div className="flex items-center gap-2 text-sm">
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold text-white ${kindColor}`}>
          {KIND_LABEL[deal.kind]}
        </span>
        <span className="font-medium">{deal.platform}</span>
        <span className="text-[var(--dim)]">{CATEGORY_LABEL[deal.category]}</span>
        {deal.origin === "manual" && <span className="text-[var(--dim)]">我记的</span>}
        <span
          className="ml-auto tracking-widest text-[var(--accent)]"
          aria-label={`价值 ${deal.valueScore} 分，满分 5 分`}
        >
          {"●".repeat(deal.valueScore)}
          <span className="text-[var(--border)]">{"●".repeat(5 - deal.valueScore)}</span>
        </span>
      </div>

      <h3 className="mt-2 text-lg font-bold leading-snug">{deal.title}</h3>
      <p className="mt-1 text-base font-bold text-[var(--accent)]">{deal.quota}</p>
      {deal.detail && <p className="mt-1 text-sm text-[var(--dim)]">{deal.detail}</p>}

      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-[var(--dim)]">
        {deal.needsCard === false && <span>免绑卡</span>}
        {deal.needsCard === true && <span>需绑卡</span>}
        {expired && deal.expiresAt && <span>已于 {deal.expiresAt} 截止</span>}
        {!expired && left !== null && deal.expiresAt && (
          <span className={left <= 3 ? "font-bold text-[var(--gold)]" : ""}>
            {left === 0 ? "今天截止" : `还剩 ${left} 天`}（{deal.expiresAt}）
          </span>
        )}
        {deal.sourceName && <span>来源：{deal.sourceName}</span>}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {deal.sourceUrl && (
          <a
            href={deal.sourceUrl}
            target="_blank"
            rel="noreferrer"
            aria-label={`去领取 ${deal.platform} ${deal.title}`}
            className="rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-bold text-[var(--on-accent)]"
          >
            去领取 ↗
          </a>
        )}
        <button
          type="button"
          aria-pressed={deal.claimed}
          onClick={onClaim}
          className={`rounded-full px-4 py-2 text-sm font-bold ${
            deal.claimed
              ? "bg-[var(--green)] text-white"
              : "bg-[var(--surface-alt)] text-[var(--text)]"
          }`}
        >
          {deal.claimed ? "✓ 已领取" : "标记已领取"}
        </button>
        <button
          type="button"
          aria-pressed={deal.favorite}
          aria-label={deal.favorite ? `取消收藏 ${deal.platform}` : `收藏 ${deal.platform}`}
          onClick={onFavorite}
          className={`rounded-full px-3 py-2 text-base leading-none ${
            deal.favorite ? "bg-[var(--gold)] text-white" : "bg-[var(--surface-alt)]"
          }`}
        >
          {deal.favorite ? "★" : "☆"}
        </button>
        {deal.origin === "manual" && (
          <>
            <button
              type="button"
              onClick={onEdit}
              className="rounded-full bg-[var(--surface-alt)] px-3 py-2 text-sm font-medium"
            >
              改一下
            </button>
            <button
              type="button"
              onClick={onDelete}
              aria-label={`删除 ${deal.platform} 这条记录`}
              className="rounded-full bg-[var(--surface-alt)] px-3 py-2 text-sm font-medium text-[var(--accent)]"
            >
              删除
            </button>
          </>
        )}
      </div>
    </li>
  );
}

function DealForm({
  editing,
  onClose,
  onSaved,
}: {
  editing: Deal | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [platform, setPlatform] = useState(editing?.platform ?? "");
  const [title, setTitle] = useState(editing?.title ?? "");
  const [quota, setQuota] = useState(editing?.quota ?? "");
  const [kind, setKind] = useState<Deal["kind"]>(editing?.kind ?? "new_user");
  const [category, setCategory] = useState<Deal["category"]>(editing?.category ?? "text");
  const [expiresAt, setExpiresAt] = useState(editing?.expiresAt ?? "");
  const [sourceUrl, setSourceUrl] = useState(editing?.sourceUrl ?? "");
  const [detail, setDetail] = useState(editing?.detail ?? "");
  const [error, setError] = useState("");

  const save = useMutation({
    mutationFn: async () => {
      const args = {
        platform: platform.trim(),
        title: title.trim(),
        quota: quota.trim(),
        kind,
        category,
        expiresAt: expiresAt || null,
        sourceUrl: sourceUrl.trim() || null,
        detail: detail.trim(),
      };
      return editing
        ? await api.updateDeal({ ...args, id: editing.id })
        : await api.addDeal(args);
    },
    onSuccess: () => onSaved(editing ? "改好了" : `记上了：「${platform.trim()}」这条在情报本里了`),
    onError: () => setError("没保存上，检查一下再试"),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!platform.trim()) return setError("平台得填一下");
    if (!title.trim()) return setError("标题得填一下");
    if (!quota.trim()) return setError("额度得填一下，比如「赠送 100 万 token」");
    setError("");
    save.mutate();
  };

  const inputClass =
    "w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-base outline-none focus:border-[var(--accent)]";
  const labelClass = "mt-4 block text-sm font-bold";

  return (
    <div
      className="fixed inset-0 z-10 flex items-end bg-black/40 sm:items-center sm:justify-center"
      role="dialog"
      aria-modal="true"
      aria-label={editing ? "修改这条福利" : "记一条福利"}
    >
      <form
        onSubmit={submit}
        className="max-h-[92vh] w-full overflow-y-auto rounded-t-3xl bg-[var(--surface)] p-5 pb-safe sm:max-w-md sm:rounded-3xl"
      >
        <div className="flex items-center justify-between">
          <h2 className="font-display text-xl font-black">
            {editing ? "改一下这条" : "记一条福利"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="rounded-full bg-[var(--surface-alt)] px-3 py-1.5 font-bold"
          >
            ✕
          </button>
        </div>

        <label className={labelClass} htmlFor="deal-platform">
          平台
        </label>
        <input
          {...FIELDS.addDeal.platform}
          id="deal-platform"
          value={platform}
          onChange={(e) => setPlatform(e.target.value)}
          placeholder="比如：智谱AI"
          className={inputClass}
        />

        <label className={labelClass} htmlFor="deal-title">
          福利标题
        </label>
        <input
          {...FIELDS.addDeal.title}
          id="deal-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="比如：新用户赠送额度"
          className={inputClass}
        />

        <label className={labelClass} htmlFor="deal-quota">
          免费额度
        </label>
        <input
          {...FIELDS.addDeal.quota}
          id="deal-quota"
          value={quota}
          onChange={(e) => setQuota(e.target.value)}
          placeholder="比如：赠送 100 万 token，有效期 3 个月"
          className={inputClass}
        />

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelClass} htmlFor="deal-kind">
              福利性质
            </label>
            <select
              id="deal-kind"
              value={kind}
              onChange={(e) => setKind(e.target.value as Deal["kind"])}
              className={inputClass}
            >
              <option value="permanent">永久免费</option>
              <option value="new_user">新用户赠额</option>
              <option value="limited">限时活动</option>
            </select>
          </div>
          <div>
            <label className={labelClass} htmlFor="deal-category">
              类型
            </label>
            <select
              id="deal-category"
              value={category}
              onChange={(e) => setCategory(e.target.value as Deal["category"])}
              className={inputClass}
            >
              <option value="text">文本API</option>
              <option value="image">生图</option>
              <option value="video">生视频</option>
              <option value="audio">语音</option>
              <option value="platform">聚合平台</option>
              <option value="other">其他</option>
            </select>
          </div>
        </div>

        <label className={labelClass} htmlFor="deal-expires">
          截止日期（没有就不填）
        </label>
        <input
          id="deal-expires"
          type="date"
          value={expiresAt}
          onChange={(e) => setExpiresAt(e.target.value)}
          className={inputClass}
        />

        <label className={labelClass} htmlFor="deal-url">
          领取链接（没有就不填）
        </label>
        <input
          {...FIELDS.addDeal.sourceUrl}
          id="deal-url"
          type="url"
          value={sourceUrl}
          onChange={(e) => setSourceUrl(e.target.value)}
          placeholder="https://…"
          className={inputClass}
        />

        <label className={labelClass} htmlFor="deal-detail">
          备注（条件、限制）
        </label>
        <input
          {...FIELDS.addDeal.detail}
          id="deal-detail"
          value={detail}
          onChange={(e) => setDetail(e.target.value)}
          placeholder="比如：需实名，每日重置"
          className={inputClass}
        />

        {error && (
          <p role="alert" className="mt-3 text-sm font-medium text-[var(--accent)]">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={save.isPending}
          className="mt-6 w-full rounded-full bg-[var(--accent)] py-3 text-base font-bold text-[var(--on-accent)] disabled:opacity-60"
        >
          {save.isPending ? "保存中…" : editing ? "保存修改" : "记上"}
        </button>
      </form>
    </div>
  );
}

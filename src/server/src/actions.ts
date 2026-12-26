import {
  defineAction,
  refreshData,
  refreshStatus,
  refreshStatusSchema,
  z,
  type ActionsModule,
  type Ctx,
} from "@hatch/space-sdk";
import { desc, eq } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as schema from "./schema";

const REFRESH_KEY = "deals";

const kindSchema = z.enum(["permanent", "new_user", "limited"]);
const categorySchema = z.enum(["text", "image", "video", "audio", "platform", "other"]);

const dealSchema = z.object({
  id: z.number(),
  platform: z.string(),
  title: z.string(),
  quota: z.string(),
  kind: kindSchema,
  category: categorySchema,
  needsCard: z.boolean().nullable(),
  expiresAt: z.string().nullable(),
  valueScore: z.number(),
  detail: z.string(),
  sourceUrl: z.string().nullable(),
  sourceName: z.string().nullable(),
  origin: z.enum(["auto", "manual"]),
  claimed: z.boolean(),
  favorite: z.boolean(),
  firstSeenAt: z.string(),
  lastSeenAt: z.string(),
});

function shanghaiToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function normalizeKey(platform: string, title: string): string {
  return `${platform} ${title}`
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "")
    .slice(0, 120);
}

const okResponse = z.object({ ok: z.literal(true) });

const manualDealRequest = z.object({
  platform: z.string().trim().min(1, "平台不能为空").max(60),
  title: z.string().trim().min(1, "标题不能为空").max(120),
  quota: z.string().trim().min(1, "额度不能为空").max(120),
  kind: kindSchema,
  category: categorySchema,
  expiresAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "截止日期格式不对")
    .nullable()
    .optional(),
  sourceUrl: z.string().trim().max(500).nullable().optional(),
  detail: z.string().trim().max(500).optional(),
});

export const Actions = {
  listDeals: defineAction({
    description: "列出全部 AI 免费额度福利情报，以及情报的刷新状态和今天的日期（上海时区）。",
    request: z.object({}),
    response: z.object({
      deals: z.array(dealSchema),
      today: z.string(),
      status: refreshStatusSchema,
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.deals)
        .orderBy(desc(schema.deals.firstSeenAt), desc(schema.deals.valueScore))
        .limit(500);
      return {
        deals: rows.map((row) => ({
          id: row.id,
          platform: row.platform,
          title: row.title,
          quota: row.quota,
          kind: row.kind,
          category: row.category,
          needsCard: row.needsCard,
          expiresAt: row.expiresAt,
          valueScore: row.valueScore,
          detail: row.detail,
          sourceUrl: row.sourceUrl,
          sourceName: row.sourceName,
          origin: row.origin,
          claimed: row.claimed,
          favorite: row.favorite,
          firstSeenAt: row.firstSeenAt.toISOString(),
          lastSeenAt: row.lastSeenAt.toISOString(),
        })),
        today: shanghaiToday(),
        status: await refreshStatus(ctx, REFRESH_KEY),
      };
    },
  }),

  refreshDeals: defineAction({
    description:
      "联网搜集最新的 AI 免费额度福利（文本 API、生图、生视频、语音、新用户赠额、限时活动），整理后更新情报库；搜不到时保留已有情报。",
    request: z.object({}),
    response: z.object({
      status: refreshStatusSchema,
      added: z.number(),
      total: z.number(),
    }),
    async handler(ctx) {
      let added = 0;
      const status = await refreshData(ctx, REFRESH_KEY, {
        label: "AI 免费额度情报",
        timeoutMs: 300_000,
        fetch: (signal) => fetchDeals(ctx, signal),
        save: async (found) => {
          added = await saveDeals(ctx, found);
        },
      });
      const rows = await ctx.db<typeof schema>().select({ id: schema.deals.id }).from(schema.deals);
      ctx.invalidateQueries();
      return { status, added, total: rows.length };
    },
  }),

  toggleClaimed: defineAction({
    description: "把一条福利标记为已领取或取消已领取。",
    request: z.object({ id: z.number().int().positive(), claimed: z.boolean() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.deals)
        .set({ claimed: args.claimed, updatedAt: new Date() })
        .where(eq(schema.deals.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  toggleFavorite: defineAction({
    description: "把一条福利加入收藏或取消收藏。",
    request: z.object({ id: z.number().int().positive(), favorite: z.boolean() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.deals)
        .set({ favorite: args.favorite, updatedAt: new Date() })
        .where(eq(schema.deals.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addDeal: defineAction({
    description: "手动记一条自己发现的 AI 免费额度福利。",
    request: manualDealRequest,
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const now = new Date();
      const [inserted] = await db
        .insert(schema.deals)
        .values({
          dedupeKey: `manual-${now.getTime()}-${Math.random().toString(36).slice(2, 8)}`,
          platform: args.platform,
          title: args.title,
          quota: args.quota,
          kind: args.kind,
          category: args.category,
          expiresAt: args.expiresAt ?? null,
          sourceUrl: cleanUrl(args.sourceUrl),
          detail: args.detail ?? "",
          origin: "manual",
          valueScore: 3,
          firstSeenAt: now,
          lastSeenAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .returning({ id: schema.deals.id });
      if (!inserted) throw new Error("没记上，再试一次");
      ctx.invalidateQueries();
      return { id: inserted.id };
    },
  }),

  updateDeal: defineAction({
    description: "修改一条手动记录的福利。",
    request: manualDealRequest.extend({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const [row] = await db
        .select()
        .from(schema.deals)
        .where(eq(schema.deals.id, args.id))
        .limit(1);
      if (!row) throw new Error("这条情报不见了");
      if (row.origin !== "manual") throw new Error("自动搜集的情报不能改，只能标记已领取或收藏");
      await db
        .update(schema.deals)
        .set({
          platform: args.platform,
          title: args.title,
          quota: args.quota,
          kind: args.kind,
          category: args.category,
          expiresAt: args.expiresAt ?? null,
          sourceUrl: cleanUrl(args.sourceUrl),
          detail: args.detail ?? "",
          updatedAt: new Date(),
        })
        .where(eq(schema.deals.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteDeal: defineAction({
    description: "删除一条手动记录的福利。",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const [row] = await db
        .select()
        .from(schema.deals)
        .where(eq(schema.deals.id, args.id))
        .limit(1);
      if (!row) throw new Error("这条情报不见了");
      if (row.origin !== "manual") throw new Error("自动搜集的情报不能删");
      await db.delete(schema.deals).where(eq(schema.deals.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
} satisfies ActionsModule;

function cleanUrl(url: string | null | undefined): string | null {
  const trimmed = url?.trim();
  if (!trimmed) return null;
  return /^https?:\/\//i.test(trimmed) ? trimmed : null;
}

interface FoundDeal {
  platform: string;
  title: string;
  quota: string;
  kind: z.infer<typeof kindSchema>;
  category: z.infer<typeof categorySchema>;
  needsCard: boolean | null;
  expiresAt: string | null;
  valueScore: number;
  detail: string;
  sourceUrl: string | null;
  sourceName: string | null;
}

const distilledSchema = z.object({
  deals: z
    .array(
      z.object({
        platform: z.string().describe("平台或厂商名，如 智谱AI、硅基流动、Cloudflare Workers AI"),
        title: z.string().describe("一句话福利标题，如 GLM-4.7-Flash 免费模型、新用户赠送额度"),
        quota: z.string().describe("免费额度原文口径，如 每天500次、赠送¥80有效期3个月、100万token/模型"),
        kind: kindSchema.describe(
          "permanent=长期免费档或0元模型；new_user=新用户一次性赠额或试用；limited=有截止日的限时活动或公测",
        ),
        category: categorySchema.describe(
          "text=文本/对话API；image=生图；video=生视频；audio=语音；platform=聚合平台；other=其他",
        ),
        needsCard: z
          .boolean()
          .nullable()
          .describe("是否需要绑卡；材料没写就填 null，不要猜"),
        expiresAt: z
          .string()
          .nullable()
          .describe("领取或活动截止日期 YYYY-MM-DD；材料明确写了才填，否则 null，不要推算"),
        valueScore: z
          .number()
          .min(1)
          .max(5)
          .describe("薅的价值：5=额度大且免绑卡长期可用；3=一般；1=很少或限制多"),
        detail: z.string().describe("条件和限制一句话，如 需实名、每日重置、并发受限；没有就写空字符串"),
        sourceUrl: z
          .string()
          .nullable()
          .describe("这条情报出自哪篇材料，逐字复制材料里给出的链接；不确定填 null"),
      }),
    )
    .max(35),
});

async function fetchDeals(ctx: Ctx, signal: AbortSignal): Promise<FoundDeal[]> {
  const today = shanghaiToday();
  const [year = "2026", month = "1"] = today.split("-");
  const ym = `${year}年${Number(month)}月`;
  const queries = [
    `AI API 免费额度 新用户赠送 token ${ym}`,
    `大模型 API 免费层 长期免费 智谱 硅基流动 百炼 火山引擎 ${ym}`,
    `AI 生图 生视频 免费额度 免费次数 ${ym}`,
    `AI 限时免费活动 赠送额度 即将截止 ${ym}`,
    `免费 LLM API 聚合平台 OpenRouter Groq Cloudflare Workers AI 免费额度 ${ym}`,
  ];
  const searches = await Promise.all(
    queries.map(async (q) => {
      try {
        return await ctx.tool.web_search(q, { language_code: "zh" });
      } catch {
        return null;
      }
    }),
  );
  signal.throwIfAborted();

  const seenUrls = new Set<string>();
  const blocks: string[] = [];
  const urlToSource = new Map<string, string | null>();
  const searchContentSchema = z.object({
    results: z.array(
      z.object({
        title: z.string(),
        url: z.string().nullable(),
        source: z.string().nullable(),
        snippet: z.string().nullable(),
      }),
    ),
  });
  for (const search of searches) {
    if (!search) continue;
    const parsed = searchContentSchema.safeParse(search.content);
    if (!parsed.success) continue;
    for (const result of parsed.data.results) {
      if (!result.url || seenUrls.has(result.url)) continue;
      seenUrls.add(result.url);
      urlToSource.set(result.url, result.source);
      blocks.push(
        `【材料】${result.title}\n链接：${result.url}\n${(result.snippet ?? "").slice(0, 3000)}`,
      );
    }
  }
  if (blocks.length === 0) {
    throw new Error("这次没搜到情报，稍后再刷新试试");
  }

  const instructions = [
    `今天是 ${today}。下面是联网搜到的 AI 免费额度福利材料，整理成情报条目。`,
    "规则：",
    "- 只收录材料里明确写了的免费额度、赠额或限时免费活动；材料说某平台没有免费层的，不要收录。",
    "- 同一平台同一福利只出一条，合并不同材料里的信息，额度口径取最具体的一版。",
    "- 数字、日期、条件一律照材料写，材料没写的不要补、不要推算；截止日期没明说就留空。",
    "- 中国平台和免绑卡的优先，国外大平台的免费层也收；纯付费折扣、需要先充值才送的不要收。",
    "- 过期活动（截止日在今天之前）不要收录。",
    "- 每条注明出自哪篇材料，链接逐字复制。",
    "",
  ].join("\n");

  // Split the material in two and distill in parallel; one half failing
  // still leaves the other half's deals.
  const half = Math.ceil(blocks.length / 2);
  const chunks = [blocks.slice(0, half), blocks.slice(half)].filter((c) => c.length > 0);
  const distilledChunks = await Promise.all(
    chunks.map(async (chunk) => {
      try {
        const result = await ctx.inference.complete(
          instructions + chunk.join("\n\n---\n\n").slice(0, 45000),
          { schema: distilledSchema, timeout_secs: 180 },
        );
        return result.deals;
      } catch {
        return [];
      }
    }),
  );
  signal.throwIfAborted();

  const byKey = new Map<string, FoundDeal>();
  for (const deal of distilledChunks.flat()) {
    const platform = deal.platform.trim();
    const title = deal.title.trim();
    const quota = deal.quota.trim();
    if (!platform || !title || !quota) continue;
    const sourceUrl =
      deal.sourceUrl && seenUrls.has(deal.sourceUrl) ? deal.sourceUrl : null;
    const expiresAt =
      deal.expiresAt && /^\d{4}-\d{2}-\d{2}$/.test(deal.expiresAt) && deal.expiresAt >= today
        ? deal.expiresAt
        : null;
    const key = normalizeKey(platform, title);
    if (byKey.has(key)) continue;
    byKey.set(key, {
      platform,
      title,
      quota,
      kind: deal.kind,
      category: deal.category,
      needsCard: deal.needsCard,
      expiresAt,
      valueScore: Math.min(5, Math.max(1, Math.round(deal.valueScore))),
      detail: deal.detail.trim().slice(0, 300),
      sourceUrl,
      sourceName: sourceUrl ? (urlToSource.get(sourceUrl) ?? null) : null,
    });
  }
  const found = [...byKey.values()];
  if (found.length === 0) {
    throw new Error("这次没整理出新的情报，稍后再刷新试试");
  }
  return found;
}

async function saveDeals(ctx: Ctx, found: FoundDeal[]): Promise<number> {
  const db = ctx.db<typeof schema>();
  const existing = await db.select().from(schema.deals);
  const byKey = new Map(existing.map((row) => [row.dedupeKey, row]));
  const now = new Date();
  const statements: BatchItem<"sqlite">[] = [];
  let added = 0;

  for (const deal of found) {
    const key = normalizeKey(deal.platform, deal.title);
    const row = byKey.get(key);
    if (!row) {
      added += 1;
      statements.push(
        db.insert(schema.deals).values({
          dedupeKey: key,
          platform: deal.platform,
          title: deal.title,
          quota: deal.quota,
          kind: deal.kind,
          category: deal.category,
          needsCard: deal.needsCard,
          expiresAt: deal.expiresAt,
          valueScore: deal.valueScore,
          detail: deal.detail,
          sourceUrl: deal.sourceUrl,
          sourceName: deal.sourceName,
          origin: "auto",
          firstSeenAt: now,
          lastSeenAt: now,
          createdAt: now,
          updatedAt: now,
        }),
      );
    } else if (row.origin === "auto") {
      statements.push(
        db
          .update(schema.deals)
          .set({
            quota: deal.quota,
            kind: deal.kind,
            category: deal.category,
            needsCard: deal.needsCard,
            expiresAt: deal.expiresAt,
            valueScore: deal.valueScore,
            detail: deal.detail,
            sourceUrl: deal.sourceUrl ?? row.sourceUrl,
            sourceName: deal.sourceName ?? row.sourceName,
            lastSeenAt: now,
            updatedAt: now,
          })
          .where(eq(schema.deals.id, row.id)),
      );
    }
  }

  const [first, ...rest] = statements;
  if (first) await db.batch([first, ...rest]);
  return added;
}

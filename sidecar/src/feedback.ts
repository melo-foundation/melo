// "Not interested" and "Don't recommend channel" on a feed item. YouTube puts
// both in a signed-in item's menu as feedback tokens, and none in a guest's.

export interface FeedbackAction {
  token: string;    // sent to /feedback to act
  undo?: string;    // sent to /feedback to take it back
  notice?: string;  // what YouTube shows in the item's place ("Video removed")
}
export interface Feedback {
  notInterested?: FeedbackAction;
  dontRecommend?: FeedbackAction;
}

// The menu icon names each action; its label is in the account's language.
const ICONS: Record<string, keyof Feedback> = {
  NOT_INTERESTED: "notInterested",
  REMOVE: "dontRecommend",
};
const LABELS: [RegExp, keyof Feedback][] = [
  [/^not interested$/i, "notInterested"],
  [/^don.t recommend channel$/i, "dontRecommend"],
];

function text(v: any): string {
  if (!v) return "";
  if (typeof v === "string") return v;
  if (typeof v.content === "string") return v.content;
  if (typeof v.simpleText === "string") return v.simpleText;
  if (Array.isArray(v.runs)) return v.runs.map((r: any) => r?.text || "").join("");
  return "";
}

function find(o: any, key: string, depth = 0): any {
  if (!o || typeof o !== "object" || depth > 14) return null;
  if (key in o) return o[key];
  for (const v of Array.isArray(o) ? o : Object.values(o)) {
    const hit = find(v, key, depth + 1);
    if (hit) return hit;
  }
  return null;
}

function action(endpoint: any): FeedbackAction | null {
  const fb = endpoint?.feedbackEndpoint;
  const token = typeof fb?.feedbackToken === "string" ? fb.feedbackToken : "";
  if (!token) return null;
  const out: FeedbackAction = { token };
  const undo = find(fb.actions, "undoFeedbackEndpoint")?.undoToken;
  if (typeof undo === "string" && undo) out.undo = undo;
  const notice = text(find(fb.actions, "notificationMultiActionRenderer")?.responseText);
  if (notice) out.notice = notice;
  return out;
}

function kindOf(icon: string, label: string): keyof Feedback | null {
  if (ICONS[icon]) return ICONS[icon];
  if (icon) return null;
  for (const [re, kind] of LABELS) if (re.test(label.trim())) return kind;
  return null;
}

// The two actions from an item's menu, in any of its forms: a renderer's
// menuServiceItemRenderer list, or a lockup's sheet of listItemViewModels.
// null when the item carries neither.
export function parseFeedback(item: any): Feedback | null {
  const out: Feedback = {};
  const visit = (o: any, depth: number): void => {
    if (!o || typeof o !== "object" || depth > 24) return;
    if (Array.isArray(o)) { for (const v of o) visit(v, depth + 1); return }
    const msi = o.menuServiceItemRenderer;
    if (msi) {
      const kind = kindOf(String(msi.icon?.iconType ?? ""), text(msi.text));
      const a = kind && action(msi.serviceEndpoint);
      if (kind && a && !out[kind]) out[kind] = a;
    }
    const li = o.listItemViewModel;
    if (li) {
      const kind = kindOf(String(li.leadingImage?.sources?.[0]?.clientResource?.imageName ?? ""), text(li.title));
      const a = kind && action(li.rendererContext?.commandContext?.onTap?.innertubeCommand);
      if (kind && a && !out[kind]) out[kind] = a;
    }
    for (const v of Object.values(o)) visit(v, depth + 1);
  };
  visit(item, 0);
  return out.notInterested || out.dontRecommend ? out : null;
}

export function withFeedback<T extends object>(o: T, item: any): T & { feedback?: Feedback } {
  const fb = parseFeedback(item);
  return fb ? { ...o, feedback: fb } : o;
}

// The body /feedback takes for one token, an action's or its undo's, as
// youtubei.js's FeedbackEndpoint builds it.
export function feedbackBody(token: string): Record<string, unknown> {
  return { feedbackTokens: [token], isFeedbackTokenUnencrypted: false, shouldMerge: false };
}

export function feedbackProcessed(data: any): boolean {
  return data?.feedbackResponses?.[0]?.isProcessed === true;
}

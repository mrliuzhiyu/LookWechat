export type Kind = 'text' | 'link' | 'image' | 'file' | 'video' | 'audio' | 'other';
export type Source = 'wechat' | 'demo';
export interface LibraryAccount { account_id:string;name:string;avatar_path?:string|null;records:number }
export interface AccountOverview { accounts:LibraryAccount[];selected:string|null;live_account:string|null;detection_error:string|null }
export interface RichItem { kind:string;sender?:string;time?:string;title?:string;text?:string;url?:string;duration?:number;items?:RichItem[];attachments?:{locator:string;name:string;size:number;variant:string}[] }
export interface RichContent {type:string;title?:string;text?:string;sender?:string;items?:RichItem[];truncated?:boolean;latitude?:string;longitude?:string;username?:string;alias?:string;region?:string;status?:string;url?:string}
export interface RecordInput {
  source_id: string; conversation_id: string; conversation_name: string;
  kind: Kind; title: string; text: string; occurred_at: string; url?: string | null; saved?: boolean;
  details?: { origin?: 'chat' | 'favorite' | 'moments'; sender?: string; sender_id?: string; source_saved?: boolean;
    avatar_path?: string; sender_avatar_path?: string; category?: string; message_type?: string; sticker_md5?:string; visuals?: Visual[];
    timestamp_known?: boolean; attachment_status?: string; asset_key?: string; occurrences?: number; duration?:number; rich?:RichContent;
    attachments?: { locator: string; name: string; size: number; variant: string }[]; raw?: Record<string, unknown> } | null;
}
export interface RecordBatch {
  schema_version: 1; source: Source; account_id: string; stream_id: string;
  cursor?: number | null; records: RecordInput[];
}
export interface ContentRecord {
  child_path?:number[];
  id: string; source: Source; account_id: string; stream_id: string; saved: boolean; record: RecordInput;
}
export type View = 'materials' | 'chats' | 'saved';
export interface Query { text: string; kind: string; source: string; saved_only: boolean; offset: number; limit: number;
  view?: string; origin?: string; account_id?: string; conversation_id?: string; category?: string;
  date_from?: string; date_until?: string; unknown_time?: boolean; before_at?:string; before_id?:string }
export interface DateBucket { day:string; count:number }
export interface Conversation { account_id: string; conversation_id: string; name: string; last_at: string; preview: string; count: number; category?: string; avatar_path?: string }
export interface Visual { key: string; status: 'ready' | 'unavailable'; preview_path?: string; thumb_path?: string; thumbnail?: boolean; first_frame?: boolean; width?: number; height?: number; animated?: boolean; message?: string }
export interface Asset { path: string; preview_path?: string; name: string; mime: string; size: number; thumbnail?: boolean; first_frame?: boolean; width?: number; height?: number; animated?: boolean; duration?:number;has_audio?:boolean;transcoded?:boolean }
export interface Page { records: ContentRecord[]; total: number }
export interface Stats { total: number; saved: number; wechat: number; demo: number }
export interface ImportResult { inserted: number; duplicates: number }
export interface Probe { platform: string; running: boolean; version: string | null; live_supported: boolean; message: string }
export interface SyncStatus {
  live_state?:string;live_inserted?:number;live_cycle_ms?:number;live_updated_ms?:number;background_message?:string;
  state: 'checking' | 'waiting' | 'reading' | 'partial' | 'synced' | 'blocked' | 'preview' | 'error';
  message: string; inserted: number; scanned: number; unavailable: number; has_more: boolean;
}
export const kindNames: Record<Kind, string> = { text: '文字', link: '链接', image: '图片', file: '文件', video: '视频', audio: '语音', other: '其他' };
export const emptyStats: Stats = { total: 0, saved: 0, wechat: 0, demo: 0 };

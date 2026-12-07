// 선택할 수 있는 모델과 단가(USD / 100만 토큰). 단가는 추정에만 쓴다 — 실제 청구는 Anthropic 콘솔 기준.
export interface ModelInfo {
  id: string;
  label: string;
  desc: string;
  inPrice: number;
  outPrice: number;
  cacheReadPrice: number;
  /** 서버 쪽 거절 대체(fallbacks) 지원 여부. Haiku 5.5 는 미지원. */
  fallback: boolean;
  searchTool: 'web_search_20260209' | 'web_search_20250305';
}

export const MODELS: ModelInfo[] = [
  { id: 'claude-opus-5-5', label: 'Opus 5.5', desc: '균형·고품질 (기본)', inPrice: 4, outPrice: 20, cacheReadPrice: 0.2, fallback: true, searchTool: 'web_search_20260209' },
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', desc: '빠르고 저렴', inPrice: 2, outPrice: 10, cacheReadPrice: 0.1, fallback: true, searchTool: 'web_search_20260209' },
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5', desc: '가장 저렴·가벼운 작업', inPrice: 0.1, outPrice: 0.5, cacheReadPrice: 0.01, fallback: false, searchTool: 'web_search_20250305' },
  { id: 'claude-fable-5-2', label: 'Fable 5.2', desc: '최고 성능 (Opus의 2배 단가)', inPrice: 8, outPrice: 40, cacheReadPrice: 0.2, fallback: true, searchTool: 'web_search_20260209' },
];

export const EFFORTS = ['low', 'medium', 'high', 'xhigh'] as const;
export const SEARCH_USD = 0.01; // 웹 검색 1회 (1,000회당 $10)

export function modelById(id: string): ModelInfo | undefined {
  return MODELS.find((m) => m.id === id);
}

export interface Tokens {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number; // 5분 캐시 쓰기(1.25배)
  cacheWrite1h?: number; // 1시간 캐시 쓰기(2배)
  searches: number;
}

export function estimateCost(m: ModelInfo, t: Tokens): number {
  return (
    (t.input * m.inPrice + t.output * m.outPrice + t.cacheRead * m.cacheReadPrice + t.cacheWrite * m.inPrice * 1.25 + (t.cacheWrite1h || 0) * m.inPrice * 2) / 1e6 +
    t.searches * SEARCH_USD
  );
}

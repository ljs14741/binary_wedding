/**
 * 청첩장별 비밀번호 실패 잠금 (IP 와 무관)
 * 10번 틀리면 그 청첩장 비밀번호 확인을 30분 막음. 컨테이너 1개라 메모리 Map 으로 충분
 */

const MAX_FAILS = 10;
const LOCK_MS = 30 * 60_000;
// 마지막 실패 뒤 이 시간 지나면 실패 횟수 초기화
const FAIL_WINDOW_MS = 30 * 60_000;
const SWEEP_INTERVAL_MS = 60_000;

type Entry = { fails: number; lastFailAt: number; lockedUntil: number };

const store = new Map<number, Entry>();
let lastSweepAt = 0;

// 만료된 항목 정리 (1분에 한 번만)
function sweep(now: number) {
    if (now - lastSweepAt < SWEEP_INTERVAL_MS) return;
    lastSweepAt = now;
    for (const [id, e] of store) {
        if (e.lockedUntil <= now && now - e.lastFailAt >= FAIL_WINDOW_MS) store.delete(id);
    }
}

/** 잠겨 있으면 남은 ms, 아니면 0 */
export function getLockRemainingMs(invitationId: number): number {
    const now = Date.now();
    sweep(now);
    const e = store.get(invitationId);
    if (!e || e.lockedUntil <= now) return 0;
    return e.lockedUntil - now;
}

/** 실패 기록. 이번 실패로 잠기면 true */
export function recordInvitationFail(invitationId: number): boolean {
    const now = Date.now();
    sweep(now);
    let e = store.get(invitationId);
    if (!e || now - e.lastFailAt >= FAIL_WINDOW_MS) {
        e = { fails: 0, lastFailAt: now, lockedUntil: 0 };
        store.set(invitationId, e);
    }
    e.fails++;
    e.lastFailAt = now;
    if (e.fails >= MAX_FAILS) {
        e.fails = 0;
        e.lockedUntil = now + LOCK_MS;
        return true;
    }
    return false;
}

/** 맞히면 실패 기록 지움 */
export function clearInvitationFails(invitationId: number) {
    store.delete(invitationId);
}

export function lockMessage(remainingMs: number): string {
    const min = Math.max(1, Math.ceil(remainingMs / 60_000));
    return `비밀번호를 여러 번 틀려서 이 청첩장은 잠시 잠겼습니다. ${min}분 뒤 다시 시도해 주세요.`;
}

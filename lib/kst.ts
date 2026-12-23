const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

export const KST = "Asia/Seoul";

/** 예식 시각은 보는 사람 휴대폰 시간대와 상관없이 한국 시각이어야 해서, 항상 한국 기준으로 쪼갬 (month 는 0부터) */
export function kstParts(input: Date | string) {
    const d = new Date(new Date(input).getTime() + KST_OFFSET_MS);
    return {
        year: d.getUTCFullYear(),
        month: d.getUTCMonth(),
        day: d.getUTCDate(),
        weekday: d.getUTCDay(),
        hour: d.getUTCHours(),
        minute: d.getUTCMinutes(),
    };
}

/** 예식 일시 입력값(2027-04-24T13:00)을 한국 시각으로 읽음 */
export function parseKst(value: string): Date {
    return new Date(`${value}+09:00`);
}

/** 예식 일시 입력칸에 넣을 값 */
export function toKstInputValue(date: Date): string {
    return new Date(date.getTime() + KST_OFFSET_MS).toISOString().slice(0, 16);
}

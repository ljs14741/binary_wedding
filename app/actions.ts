"use server";

import { prisma } from "@/lib/prisma";
import { uploadFile, deleteInvitationUploads } from "@/lib/upload";
import { redirect } from "next/navigation";
import bcrypt from "bcryptjs";
import { getClientIp, checkRateLimit } from "@/lib/rateLimit";
import { getLockRemainingMs, recordInvitationFail, clearInvitationFails, lockMessage } from "@/lib/invitationLock";
import { mkdir, rename, rm } from "fs/promises";
import { basename, join } from "path";
import { isValidTemplateId, DEFAULT_TEMPLATE_ID } from "@/components/templates/meta";
import { BGM_NONE, bgmFormError } from "@/lib/bgm";
import { normalizeParentMark } from "@/lib/parentMark";
import { serializeHeroText } from "@/lib/heroText";

/** 클래식 메인 사진 위 글자색 (위·아래). 둘 다 흰색이면 null */
function readHeroTextColor(formData: FormData): string | null {
    return serializeHeroText(formData.get("hero_text_top"), formData.get("hero_text_bottom"));
}

/** 폼의 template_type 값. 등록되지 않은 값이면 기본 템플릿으로 */
function readTemplateType(formData: FormData): string {
    const v = formData.get("template_type");
    return isValidTemplateId(v) ? v : DEFAULT_TEMPLATE_ID;
}

// 랜덤 ID 생성 헬퍼
function generateRandomId() {
    return Math.random().toString(36).substring(2, 10);
}

// url_id 중복 없이 생성 (최대 5회 재시도)
async function generateUniqueUrlId(): Promise<string> {
    for (let i = 0; i < 5; i++) {
        const url_id = generateRandomId();
        const existing = await prisma.invitations.findUnique({ where: { url_id } });
        if (!existing) return url_id;
    }
    throw new Error("청첩장 ID 생성에 실패했습니다. 잠시 후 다시 시도해 주세요.");
}

/** 사전 업로드된 /uploads/temp/* 파일을 url_id/폴더로 이동 */
async function moveTempUrl(url: string, url_id: string, folder: "main" | "middle" | "og" | "gallery" | "bgm" | "profile"): Promise<string> {
    if (!url.startsWith("/uploads/temp/")) return url;
    const filename = basename(url);
    const source = join(process.cwd(), "public", url.replace(/^\//, ""));
    const targetDir = join(process.cwd(), "public", "uploads", url_id, folder);
    const target = join(targetDir, filename);
    await mkdir(targetDir, { recursive: true });
    await rename(source, target);
    return `/uploads/${url_id}/${folder}/${filename}`;
}

const TEMP_BGM_REGEX = /^\/uploads\/temp\/[\w-]+\.(mp3|m4a)$/;

/** 이 청첩장 폴더에 저장된 파일 경로인지 (다른 청첩장 파일 지정 방지) */
function isOwnUploadUrl(url: string, url_id: string, folder: "bgm" | "profile"): boolean {
    const exts = folder === "bgm" ? "mp3|m4a" : "jpg|png|gif|webp";
    return new RegExp(`^/uploads/${url_id}/${folder}/[\\w-]+\\.(${exts})$`).test(url);
}

function isOwnBgmUrl(url: string, url_id: string): boolean {
    return isOwnUploadUrl(url, url_id, "bgm");
}

const TEMP_IMAGE_REGEX = /^\/uploads\/temp\/[\w-]+\.(jpg|png|gif|webp)$/;
const PROFILE_SIDES = ["groom", "bride"] as const;

/** 프로필 사진 폼 검사 - 사진 옮기기 전에 호출. 폼에 섹션이 없으면(다른 템플릿) 검사 안 함 */
function validateProfilePhotos(formData: FormData, url_id: string) {
    if (!formData.get("profile_photos")) return;
    if (formData.get("profile_uploading")) throw new Error("프로필 사진 업로드가 진행 중입니다. 잠시만 기다려주세요.");
    for (const side of PROFILE_SIDES) {
        const url = String(formData.get(`${side}_photo_url`) ?? "").trim();
        if (url && !TEMP_IMAGE_REGEX.test(url) && !isOwnUploadUrl(url, url_id, "profile")) {
            throw new Error("프로필 사진이 올바르지 않습니다. 다시 올려 주세요.");
        }
    }
}

/**
 * 폼의 프로필 사진 → DB 값 (validateProfilePhotos 통과 후 호출)
 * 섹션이 없으면 빈 객체(기존 값 유지), 빈 값이면 null(미니미), temp면 profile 폴더로 이동
 */
async function readProfilePhotos(formData: FormData, url_id: string): Promise<{ groom_photo_url?: string | null; bride_photo_url?: string | null }> {
    if (!formData.get("profile_photos")) return {};
    const read = async (side: (typeof PROFILE_SIDES)[number]) => {
        const url = String(formData.get(`${side}_photo_url`) ?? "").trim();
        return url ? moveTempUrl(url, url_id, "profile") : null;
    };
    return { groom_photo_url: await read("groom"), bride_photo_url: await read("bride") };
}

/** 배경음악 폼 검사 - 사진 옮기기 전에 호출해야 실패해도 temp 파일이 남음 */
function validateBgm(formData: FormData, url_id: string) {
    const error = bgmFormError(formData);
    if (error) throw new Error(error);
    if (formData.get("bgm_mode") !== "custom") return;
    const url = String(formData.get("bgm_url")).trim();
    if (!TEMP_BGM_REGEX.test(url) && !isOwnBgmUrl(url, url_id)) throw new Error("배경음악 파일이 올바르지 않습니다. 다시 올려 주세요.");
}

/**
 * 폼의 배경음악 설정 → DB bgm_url 값 (validateBgm 통과 후 호출)
 * default: null(기본곡) / none: "none" / custom: temp 업로드는 이동, 이 청첩장의 기존 곡은 유지
 */
async function readBgmUrl(formData: FormData, url_id: string): Promise<string | null> {
    const mode = formData.get("bgm_mode");
    if (mode === "none") return BGM_NONE;
    if (mode !== "custom") return null;
    return moveTempUrl(String(formData.get("bgm_url")).trim(), url_id, "bgm");
}

/** 부모님 고인 표시 4개 (선택, 표시 안 함이면 null) */
function readParentMarks(formData: FormData) {
    const read = (key: string) => normalizeParentMark(formData.get(key)) || null;
    return {
        groom_father_mark: read("groom_father_mark"),
        groom_mother_mark: read("groom_mother_mark"),
        bride_father_mark: read("bride_father_mark"),
        bride_mother_mark: read("bride_mother_mark"),
    };
}

/** 하위 호환 */
async function moveTempGalleryUrlToInvitation(url: string, url_id: string): Promise<string> {
    return moveTempUrl(url, url_id, "gallery");
}

// 필수 텍스트 필드 검증
function validateRequiredFields(data: {
    groom_name?: string; bride_name?: string;
    wedding_date_str?: string; location_name?: string; location_address?: string;
}) {
    const errors: string[] = [];
    if (!data.groom_name?.trim()) errors.push("신랑 성함");
    if (!data.bride_name?.trim()) errors.push("신부 성함");
    if (!data.wedding_date_str?.trim()) errors.push("예식 일시");
    if (!data.location_name?.trim()) errors.push("예식장 이름");
    if (!data.location_address?.trim()) errors.push("주소");
    if (errors.length > 0) throw new Error(`필수 입력 항목을 확인해 주세요: ${errors.join(", ")}`);
}

/** 청첩장 생성 중복 요청 차단: clientId + 신랑/신부/예식일 조합으로 짧은 시간 내 동일 요청 거부 */
const CREATE_DEDUPE_WINDOW_MS = 15_000;
const createDedupeStore = new Map<string, number>();

function checkCreateDedupe(clientId: string, groom_name: string, bride_name: string, wedding_date_str: string): void {
    const key = `create:${clientId}:${String(groom_name).trim()}:${String(bride_name).trim()}:${String(wedding_date_str).trim()}`;
    const now = Date.now();
    const last = createDedupeStore.get(key);
    if (last != null && now - last < CREATE_DEDUPE_WINDOW_MS) {
        throw new Error("잠시 전에 동일한 요청이 처리되었습니다. 중복 생성이 방지되었습니다.");
    }
    createDedupeStore.set(key, now);
    // 오래된 항목 정리 (60초 초과)
    if (createDedupeStore.size > 500) {
        for (const [k, t] of createDedupeStore.entries()) {
            if (now - t > 60_000) createDedupeStore.delete(k);
        }
    }
}

// ----------------------------------------------------------------------
// 1. 내 청첩장 조회 (로그인/관리 페이지용)
// ----------------------------------------------------------------------
export async function getMyInvitations(formData: FormData) {
    const ip = await getClientIp();
    const { limited, message: limitMsg } = await checkRateLimit("getMyInvitations", ip);
    if (limited) return { success: false, message: limitMsg ?? "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요." };

    const name = formData.get("name") as string;
    const phone = formData.get("phone") as string;
    const inputPassword = formData.get("password") as string;

    if (!name || !phone || !inputPassword) {
        return { success: false, message: "모든 정보를 입력해주세요." };
    }

    const candidates = await prisma.invitations.findMany({
        where: {
            OR: [
                { groom_name: name, groom_contact: phone },
                { bride_name: name, bride_contact: phone },
            ],
        },
        orderBy: { created_at: "desc" },
    });

    if (candidates.length === 0) {
        return { success: false, message: "일치하는 정보가 없습니다." };
    }

    const matchedInvitations = [];
    const unmatchedIds: number[] = [];
    let lockedRemainingMs = 0;
    for (const invitation of candidates) {
        // 잠긴 청첩장은 비밀번호 비교 자체를 안 함
        const remaining = getLockRemainingMs(invitation.id);
        if (remaining > 0) {
            lockedRemainingMs = Math.max(lockedRemainingMs, remaining);
            continue;
        }
        const isMatch = await bcrypt.compare(inputPassword, invitation.password);
        if (!isMatch) {
            unmatchedIds.push(invitation.id);
        } else {
            clearInvitationFails(invitation.id);
            // 비밀번호 해시는 브라우저로 보내지 않음
            const { password: _pw, ...rest } = invitation;
            matchedInvitations.push({
                ...rest,
                location_lat: rest.location_lat ? Number(rest.location_lat) : 0,
                location_lng: rest.location_lng ? Number(rest.location_lng) : 0,
            });
        }
    }

    if (matchedInvitations.length === 0) {
        // 하나도 못 맞히면 후보 청첩장마다 실패 1번
        for (const id of unmatchedIds) {
            if (recordInvitationFail(id)) lockedRemainingMs = Math.max(lockedRemainingMs, getLockRemainingMs(id));
        }
        if (lockedRemainingMs > 0) return { success: false, message: lockMessage(lockedRemainingMs) };
        return { success: false, message: "비밀번호가 일치하지 않습니다." };
    }

    return { success: true, data: matchedInvitations };
}

// ----------------------------------------------------------------------
// 2. 청첩장 생성 (Create) - [수정됨: Redirect 위치 변경]
// ----------------------------------------------------------------------
export async function createInvitation(formData: FormData) {
    const ip = await getClientIp();
    const { limited, message: limitMsg } = await checkRateLimit("createInvitation", ip);
    if (limited) throw new Error(limitMsg ?? "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.");

    const _clientId = (formData.get("_clientId") as string) ?? "";
    const template_type = readTemplateType(formData);
    const groom_name = (formData.get("groom_name") as string) ?? "";
    const bride_name = (formData.get("bride_name") as string) ?? "";
    const wedding_date_str = (formData.get("wedding_date") as string) ?? "";
    if (_clientId) {
        checkCreateDedupe(_clientId, groom_name, bride_name, wedding_date_str);
    }

    const mainImageUrls = formData.getAll("mainImageUrls").map(v => String(v).trim()).filter(v => v.startsWith("/uploads/"));
    const mainFiles = formData.getAll("mainImages") as File[];
    const hasMainUrls = mainImageUrls.length >= 3;
    const hasMainFiles = mainFiles.length >= 3 && (mainFiles[0]?.size ?? 0) > 0;
    if (!hasMainUrls && !hasMainFiles) throw new Error("메인 슬라이드 사진 3장이 필요합니다.");

    const middleImageUrl = (formData.get("middleImageUrl") as string ?? "").trim();
    const middleFile = formData.get("middleImage") as File | null;
    const hasMiddleUrl = middleImageUrl.startsWith("/uploads/");
    const hasMiddleFile = !!middleFile && middleFile.size > 0;
    if (!hasMiddleUrl && !hasMiddleFile) throw new Error("초대장 대표 사진 1장이 필요합니다.");

    const ogImageUrl = (formData.get("ogImageUrl") as string ?? "").trim();
    const ogFile = formData.get("ogImage") as File | null;
    const galleryFiles = formData.getAll("galleryImages") as File[];
    const galleryImageUrls = formData
        .getAll("galleryImageUrls")
        .map((v) => String(v).trim())
        .filter((v) => v.startsWith("/uploads/"));
    const hasGalleryFiles = galleryFiles.length > 0 && (galleryFiles[0]?.size ?? 0) > 0;
    if (!hasGalleryFiles && galleryImageUrls.length < 1) throw new Error("갤러리 사진 최소 1장이 필요합니다.");

    // 2. 비밀번호 암호화
    const rawPassword = formData.get("password") as string;
    // 새 청첩장만 6자 이상 (기존 4~5자 청첩장은 확인할 때 길이 안 봄)
    if (!rawPassword || rawPassword.length < 6 || rawPassword.length > 20) {
        throw new Error("비밀번호는 6~20자리로 입력해 주세요.");
    }
    const hashedPassword = await bcrypt.hash(rawPassword, 10);

    // 3. 텍스트 데이터 추출 및 검증 (groom_name, bride_name, wedding_date_str는 상단 dedupe에서 이미 추출)
    const groom_contact = formData.get("groom_contact") as string;
    const groom_order = (formData.get("groom_order") as string) || null;
    const groom_father = formData.get("groom_father") as string;
    const groom_father_contact = formData.get("groom_father_contact") as string;
    const groom_mother = formData.get("groom_mother") as string;
    const groom_mother_contact = formData.get("groom_mother_contact") as string;

    const bride_contact = formData.get("bride_contact") as string;
    const bride_order = (formData.get("bride_order") as string) || null;
    const bride_father = formData.get("bride_father") as string;
    const bride_father_contact = formData.get("bride_father_contact") as string;
    const bride_mother = formData.get("bride_mother") as string;
    const bride_mother_contact = formData.get("bride_mother_contact") as string;

    const location_name = formData.get("location_name") as string;
    const location_detail = formData.get("location_detail") as string;
    const location_address = formData.get("location_address") as string;
    const coords = await getCoords(location_address);
    const welcome_msg = formData.get("welcome_msg") as string;
    const notice = ((formData.get("notice") as string) ?? "").trim() || null;

    const transport_subway = formData.get("transport_subway") as string;
    const transport_bus = formData.get("transport_bus") as string;
    const transport_parking = formData.get("transport_parking") as string;

    const accounts = [];
    if (formData.get("account_groom_bank")) accounts.push({ side: "groom", name: groom_name, bank: formData.get("account_groom_bank") as string, num: formData.get("account_groom_num") as string });
    if (formData.get("account_groom_f_bank")) accounts.push({ side: "groom_f", name: groom_father, bank: formData.get("account_groom_f_bank") as string, num: formData.get("account_groom_f_num") as string });
    if (formData.get("account_groom_m_bank")) accounts.push({ side: "groom_m", name: groom_mother, bank: formData.get("account_groom_m_bank") as string, num: formData.get("account_groom_m_num") as string });
    if (formData.get("account_bride_bank")) accounts.push({ side: "bride", name: bride_name, bank: formData.get("account_bride_bank") as string, num: formData.get("account_bride_num") as string });
    if (formData.get("account_bride_f_bank")) accounts.push({ side: "bride_f", name: bride_father, bank: formData.get("account_bride_f_bank") as string, num: formData.get("account_bride_f_num") as string });
    if (formData.get("account_bride_m_bank")) accounts.push({ side: "bride_m", name: bride_mother, bank: formData.get("account_bride_m_bank") as string, num: formData.get("account_bride_m_num") as string });

    const interviews = [
        { q: (formData.get("interview_q1") as string)?.trim() || "", a: (formData.get("interview_a1") as string)?.trim() || "" },
        { q: (formData.get("interview_q2") as string)?.trim() || "", a: (formData.get("interview_a2") as string)?.trim() || "" },
    ].filter(i => i.q && i.a);

    validateRequiredFields({ groom_name, bride_name, wedding_date_str, location_name, location_address });

    const url_id = await generateUniqueUrlId();
    validateBgm(formData, url_id);
    validateProfilePhotos(formData, url_id);
    let successId = "";

    try {
        // url_id 기준 폴더 구조로 업로드: uploads/{url_id}/main | middle | gallery
        const validMainUrls = hasMainUrls
            ? await Promise.all(mainImageUrls.map(url => moveTempUrl(url, url_id, "main")))
            : (await Promise.all(mainFiles.map(f => uploadFile(f, `${url_id}/main`)))).filter(url => url !== "");

        const middlePhotoUrl = hasMiddleUrl
            ? await moveTempUrl(middleImageUrl, url_id, "middle")
            : await uploadFile(middleFile, `${url_id}/middle`);

        let ogPhotoUrl: string | null = null;
        if (ogImageUrl.startsWith("/uploads/")) {
            ogPhotoUrl = await moveTempUrl(ogImageUrl, url_id, "og");
        } else if (ogFile && ogFile.size > 0) {
            ogPhotoUrl = await uploadFile(ogFile, `${url_id}/og`);
        }

        const validGalleryUrls = galleryImageUrls.length > 0
            ? await Promise.all(galleryImageUrls.map((url) => moveTempGalleryUrlToInvitation(url, url_id)))
            : (await Promise.all(galleryFiles.map((f) => uploadFile(f, `${url_id}/gallery`))))
                .filter((url) => url !== "");

        const bgm_url = await readBgmUrl(formData, url_id);
        const profilePhotos = await readProfilePhotos(formData, url_id);

        await prisma.invitations.create({
            data: {
                url_id,
                password: hashedPassword,
                template_type,
                hero_text_color: readHeroTextColor(formData),

                groom_name, groom_contact, groom_order, groom_father, groom_father_contact, groom_mother, groom_mother_contact,
                bride_name, bride_contact, bride_order, bride_father, bride_father_contact, bride_mother, bride_mother_contact,

                wedding_date: new Date(wedding_date_str),
                location_name, location_detail, location_address,
                location_lat: coords?.lat ?? null,
                location_lng: coords?.lng ?? null,

                transport_subway, transport_bus, transport_parking,
                welcome_msg, notice,

                main_photo_url: JSON.stringify(validMainUrls),
                middle_photo_url: middlePhotoUrl,
                og_photo_url: ogPhotoUrl,
                bgm_url,
                ...profilePhotos,
                ...readParentMarks(formData),

                invitation_photos: {
                    create: validGalleryUrls.map((url, i) => ({ photo_url: url, sort_order: i }))
                },
                invitation_accounts: {
                    create: accounts.map(acc => ({
                        side: acc.side,
                        bank_name: acc.bank,
                        account_number: acc.num,
                        owner_name: acc.name
                    }))
                },
                invitation_interviews: {
                    create: interviews.map(iv => ({
                        question: iv.q,
                        answer: iv.a
                    }))
                }
            },
        });

        successId = url_id; // [중요] DB 저장 성공 시 ID 할당

    } catch (error) {
        console.error("Create Invitation Error:", error);
        throw new Error("청첩장 생성에 실패했습니다.");
    }

    // [중요] try-catch 문 밖에서 redirect 실행
    if (successId) {
        // 완성 공유 시트 띄우기용 표시
        redirect(`/${successId}?created=1`);
    }
}

// ----------------------------------------------------------------------
// 3. ID로 상세 조회 (Detail / Update용)
// ----------------------------------------------------------------------
export async function getInvitationById(id: string) {
    const invitation = await prisma.invitations.findUnique({
        where: { url_id: id },
        include: {
            invitation_photos: { orderBy: { sort_order: 'asc' } },
            invitation_accounts: true,
            invitation_interviews: true,
        }
    });
    if (!invitation) return null;
    // 서버 액션이라 누구나 부를 수 있음 → 비밀번호 해시는 빼고 돌려줌
    const { password: _pw, ...rest } = invitation;
    return rest;
}

// 청첩장 비밀번호를 서버에서 확인 (수정·삭제 전에 꼭 거침). 브루트포스 막으려고 IP 당 횟수 제한 + 청첩장별 10번 실패 시 30분 잠금
async function checkInvitationPassword(
    where: { id: number } | { url_id: string },
    password: string,
): Promise<{ ok: true; invitation: NonNullable<Awaited<ReturnType<typeof prisma.invitations.findUnique>>> } | { ok: false; message: string }> {
    const ip = await getClientIp();
    const { limited, message: limitMsg } = await checkRateLimit("verifyPassword", ip);
    if (limited) return { ok: false, message: limitMsg ?? "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요." };
    if (!password) return { ok: false, message: "비밀번호를 입력해 주세요." };
    const invitation = await prisma.invitations.findUnique({ where });
    if (!invitation) return { ok: false, message: "청첩장을 찾을 수 없습니다." };
    const remaining = getLockRemainingMs(invitation.id);
    if (remaining > 0) return { ok: false, message: lockMessage(remaining) };
    if (!(await bcrypt.compare(password, invitation.password))) {
        if (recordInvitationFail(invitation.id)) return { ok: false, message: lockMessage(getLockRemainingMs(invitation.id)) };
        return { ok: false, message: "비밀번호가 일치하지 않습니다." };
    }
    clearInvitationFails(invitation.id);
    return { ok: true, invitation };
}

// 수정 화면 들어가기 전 비밀번호 확인
export async function verifyInvitationPassword(url_id: string, password: string) {
    const r = await checkInvitationPassword({ url_id }, password);
    return r.ok ? { success: true } : { success: false, message: r.message };
}

// ----------------------------------------------------------------------
// 4. 청첩장 삭제 (Delete) - DB + 업로드 폴더 삭제. 비밀번호 맞아야만 지움
// ----------------------------------------------------------------------
export async function deleteInvitation(id: number, password: string) {
    const r = await checkInvitationPassword({ id }, password);
    if (!r.ok) return { success: false, message: r.message };
    await prisma.invitations.delete({ where: { id } });
    if (r.invitation.url_id) {
        await deleteInvitationUploads(r.invitation.url_id);
    }
    return { success: true };
}

// ----------------------------------------------------------------------
// 5. 청첩장 수정 (Update) - [수정됨: Redirect 위치 변경]
// ----------------------------------------------------------------------
export async function updateInvitation(formData: FormData) {
    const url_id = formData.get("url_id") as string;

    // 1. 기존 데이터 확인 + 비밀번호 서버에서 확인 (화면 확인만 믿지 않음)
    const auth = await checkInvitationPassword({ url_id }, (formData.get("_auth_password") as string) ?? "");
    if (!auth.ok) throw new Error(auth.message);
    const existing = auth.invitation;
    validateBgm(formData, url_id);
    validateProfilePhotos(formData, url_id);

    // 2. 메인 사진 업데이트
    const mainImageUrls = formData.getAll("mainImageUrls").map(v => String(v).trim()).filter(v => v.startsWith("/uploads/"));
    const mainFiles = formData.getAll("mainImages") as File[];
    let mainPhotoUrl = existing.main_photo_url;

    if (mainImageUrls.length >= 3) {
        const movedUrls = await Promise.all(mainImageUrls.map(url => moveTempUrl(url, url_id, "main")));
        mainPhotoUrl = JSON.stringify(movedUrls);
    } else if (mainFiles.length > 0 && (mainFiles[0]?.size ?? 0) > 0) {
        const newMainUrls = await Promise.all(mainFiles.map((f) => uploadFile(f, `${url_id}/main`)));
        mainPhotoUrl = JSON.stringify(newMainUrls.filter((url) => url !== ""));
    }

    // 3. 중간 사진 업데이트
    const middleImageUrl = (formData.get("middleImageUrl") as string ?? "").trim();
    const middleFile = formData.get("middleImage") as File | null;
    let middlePhotoUrl = existing.middle_photo_url;

    if (middleImageUrl.startsWith("/uploads/")) {
        middlePhotoUrl = await moveTempUrl(middleImageUrl, url_id, "middle");
    } else if (middleFile && middleFile.size > 0) {
        middlePhotoUrl = await uploadFile(middleFile, `${url_id}/middle`);
    }

    // 3-1. 카톡 공유용 이미지 업데이트 (선택)
    const ogImageUrl = (formData.get("ogImageUrl") as string ?? "").trim();
    const ogFile = formData.get("ogImage") as File | null;
    let ogPhotoUrl = existing.og_photo_url;
    if (ogImageUrl.startsWith("/uploads/")) {
        ogPhotoUrl = await moveTempUrl(ogImageUrl, url_id, "og");
    } else if (ogFile && ogFile.size > 0) {
        ogPhotoUrl = await uploadFile(ogFile, `${url_id}/og`);
    }

    // 3-2. 배경음악
    const bgm_url = await readBgmUrl(formData, url_id);

    // 3-3. 웨딩홈피 프로필 사진 (선택)
    const profilePhotos = await readProfilePhotos(formData, url_id);

    // 4. 갤러리 업데이트
    const galleryFiles = formData.getAll("galleryImages") as File[];
    const galleryImageUrls = formData
        .getAll("galleryImageUrls")
        .map((v) => String(v).trim())
        .filter((v) => v.startsWith("/uploads/"));
    const hasNewGallery = (galleryFiles.length > 0 && galleryFiles[0].size > 0) || galleryImageUrls.length > 0;

    // 5. 텍스트 데이터
    const template_type = readTemplateType(formData);
    const groom_name = formData.get("groom_name") as string;
    const groom_contact = formData.get("groom_contact") as string;
    const groom_order = (formData.get("groom_order") as string) || null;
    const groom_father = formData.get("groom_father") as string;
    const groom_father_contact = formData.get("groom_father_contact") as string;
    const groom_mother = formData.get("groom_mother") as string;
    const groom_mother_contact = formData.get("groom_mother_contact") as string;

    const bride_name = formData.get("bride_name") as string;
    const bride_contact = formData.get("bride_contact") as string;
    const bride_order = (formData.get("bride_order") as string) || null;
    const bride_father = formData.get("bride_father") as string;
    const bride_father_contact = formData.get("bride_father_contact") as string;
    const bride_mother = formData.get("bride_mother") as string;
    const bride_mother_contact = formData.get("bride_mother_contact") as string;

    const wedding_date_str = formData.get("wedding_date") as string;
    const location_name = formData.get("location_name") as string;
    const location_detail = formData.get("location_detail") as string;
    const location_address = formData.get("location_address") as string;

    const transport_subway = formData.get("transport_subway") as string;
    const transport_bus = formData.get("transport_bus") as string;
    const transport_parking = formData.get("transport_parking") as string;

    const welcome_msg = formData.get("welcome_msg") as string;
    const notice = ((formData.get("notice") as string) ?? "").trim() || null;

    validateRequiredFields({ groom_name, bride_name, wedding_date_str, location_name, location_address });

    // 6. 주소 변경 시 좌표 갱신 (지도 표시용)
    const coords = location_address ? await getCoords(location_address) : null;

    // 7. 계좌 정보 수집 (EditForm과 동일한 필드명)
    const accounts = [];
    if (formData.get("account_groom_bank")) accounts.push({ side: "groom", name: groom_name, bank: formData.get("account_groom_bank") as string, num: formData.get("account_groom_num") as string });
    if (formData.get("account_groom_f_bank")) accounts.push({ side: "groom_f", name: groom_father, bank: formData.get("account_groom_f_bank") as string, num: formData.get("account_groom_f_num") as string });
    if (formData.get("account_groom_m_bank")) accounts.push({ side: "groom_m", name: groom_mother, bank: formData.get("account_groom_m_bank") as string, num: formData.get("account_groom_m_num") as string });
    if (formData.get("account_bride_bank")) accounts.push({ side: "bride", name: bride_name, bank: formData.get("account_bride_bank") as string, num: formData.get("account_bride_num") as string });
    if (formData.get("account_bride_f_bank")) accounts.push({ side: "bride_f", name: bride_father, bank: formData.get("account_bride_f_bank") as string, num: formData.get("account_bride_f_num") as string });
    if (formData.get("account_bride_m_bank")) accounts.push({ side: "bride_m", name: bride_mother, bank: formData.get("account_bride_m_bank") as string, num: formData.get("account_bride_m_num") as string });

    // 8. 인터뷰 정보 수집 (스위치 off 시 필드 미제출 → 빈 배열 → 기존 인터뷰 삭제)
    const interviews = [
        { q: (formData.get("interview_q1") as string)?.trim() || "", a: (formData.get("interview_a1") as string)?.trim() || "" },
        { q: (formData.get("interview_q2") as string)?.trim() || "", a: (formData.get("interview_a2") as string)?.trim() || "" },
    ].filter(i => i.q && i.a);

    await prisma.invitations.update({
        where: { url_id },
        data: {
            template_type,
            hero_text_color: readHeroTextColor(formData),
            groom_name, groom_contact, groom_order, groom_father, groom_father_contact, groom_mother, groom_mother_contact,
            bride_name, bride_contact, bride_order, bride_father, bride_father_contact, bride_mother, bride_mother_contact,

            wedding_date: new Date(wedding_date_str),
            location_name, location_detail, location_address,
            location_lat: coords?.lat ?? existing.location_lat,
            location_lng: coords?.lng ?? existing.location_lng,

            transport_subway, transport_bus, transport_parking,
            welcome_msg, notice,

            main_photo_url: mainPhotoUrl,
            middle_photo_url: middlePhotoUrl,
            og_photo_url: ogPhotoUrl,
            bgm_url,
            ...profilePhotos,
            ...readParentMarks(formData),

            ...(hasNewGallery && {
                invitation_photos: {
                    deleteMany: {},
                    create: (
                        galleryImageUrls.length > 0
                            ? await Promise.all(galleryImageUrls.map((url) => moveTempGalleryUrlToInvitation(url, url_id)))
                            : (await Promise.all(galleryFiles.map((f) => uploadFile(f, `${url_id}/gallery`)))).filter((url) => url !== "")
                    ).map((url, i) => ({ photo_url: url, sort_order: i }))
                }
            }),

            // 계좌·인터뷰 항상 전체 교체 (수정 반영)
            invitation_accounts: {
                deleteMany: {},
                create: accounts.map(acc => ({
                    side: acc.side,
                    bank_name: acc.bank,
                    account_number: acc.num,
                    owner_name: acc.name
                }))
            },
            invitation_interviews: {
                deleteMany: {},
                create: interviews.map(iv => ({
                    question: iv.q,
                    answer: iv.a
                }))
            }
        }
    });

    // 곡·프로필 사진을 바꾸거나 빼면 예전 파일 삭제 (디스크 절약)
    const removeFile = (url: string) => rm(join(process.cwd(), "public", url.slice(1)), { force: true }).catch(() => {});
    if (existing.bgm_url && existing.bgm_url !== bgm_url && isOwnBgmUrl(existing.bgm_url, url_id)) {
        await removeFile(existing.bgm_url);
    }
    for (const key of ["groom_photo_url", "bride_photo_url"] as const) {
        const prev = existing[key];
        if (key in profilePhotos && prev && prev !== profilePhotos[key] && isOwnUploadUrl(prev, url_id, "profile")) {
            await removeFile(prev);
        }
    }

    // [중요] 여기도 마찬가지로 try-catch가 없다면 바로 써도 되지만,
    // 안전하게 하단에 배치하는 습관이 좋습니다.
    redirect(`/${url_id}`);
}

/** 만들기·수정 미리보기 지도용 좌표. 못 찾거나 제한 걸리면 null */
export async function getPreviewCoords(address: string): Promise<{ lat: number; lng: number } | null> {
    const query = String(address ?? "").trim().slice(0, 200);
    if (!query) return null;
    const ip = await getClientIp();
    const { limited } = await checkRateLimit("previewCoords", ip);
    if (limited) return null;
    return getCoords(query);
}

async function getCoords(address: string) {
    try {
        const res = await fetch(`https://maps.apigw.ntruss.com/map-geocode/v2/geocode?query=${encodeURIComponent(address)}`, {
            headers: {
                "X-NCP-APIGW-API-KEY-ID": process.env.NAVER_CLIENT_ID!,
                "X-NCP-APIGW-API-KEY": process.env.NAVER_CLIENT_SECRET!,
                "Accept": "application/json" // 명시적으로 추가 권장
            },
        });

        const data = await res.json();

        if (data.addresses && data.addresses.length > 0) {
            return {
                lat: parseFloat(data.addresses[0].y),
                lng: parseFloat(data.addresses[0].x),
            };
        }
        // 주소를 못 찾으면 null 반환
        return null;
    } catch (error) {
        console.error("Geocoding API Error:", error);
        return null;
    }
}

// ----------------------------------------------------------------------
// 6. 방명록 작성
// ----------------------------------------------------------------------
export async function createGuestbookEntry(url_id: string, formData: FormData) {
    const ip = await getClientIp();
    const { limited, message: limitMsg } = await checkRateLimit("createGuestbook", ip);
    if (limited) return { success: false, message: limitMsg ?? "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요." };

    const author_name = (formData.get("author_name") as string)?.trim();
    const password = formData.get("password") as string;
    const message = (formData.get("message") as string)?.trim();

    if (!author_name || author_name.length > 50) {
        return { success: false, message: "성함을 입력해 주세요. (50자 이내)" };
    }
    if (!password || password.length < 4 || password.length > 20) {
        return { success: false, message: "비밀번호는 4~20자로 입력해 주세요." };
    }
    if (!message || message.length > 500) {
        return { success: false, message: "메시지를 입력해 주세요. (500자 이내)" };
    }

    const invitation = await prisma.invitations.findUnique({ where: { url_id } });
    if (!invitation) return { success: false, message: "청첩장을 찾을 수 없습니다." };

    const hashedPassword = await bcrypt.hash(password, 10);

    await prisma.invitation_guestbook.create({
        data: {
            invitation_id: invitation.id,
            author_name,
            password: hashedPassword,
            message,
        },
    });

    return { success: true, message: "축하 메시지가 등록되었습니다." };
}

// ----------------------------------------------------------------------
// 7. 방명록 수정 (성함, 메시지 둘 다 수정 가능)
// ----------------------------------------------------------------------
export async function updateGuestbookEntry(id: number, password: string, author_name: string, message: string) {
    const entry = await prisma.invitation_guestbook.findUnique({ where: { id } });
    if (!entry) return { success: false, message: "해당 메시지를 찾을 수 없습니다." };

    const isMatch = await bcrypt.compare(password, entry.password);
    if (!isMatch) return { success: false, message: "비밀번호가 일치하지 않습니다." };

    const trimmedName = author_name?.trim();
    if (!trimmedName || trimmedName.length > 50) return { success: false, message: "성함을 입력해 주세요. (50자 이내)" };

    const trimmedMsg = message?.trim();
    if (!trimmedMsg || trimmedMsg.length > 500) return { success: false, message: "메시지를 입력해 주세요. (500자 이내)" };

    await prisma.invitation_guestbook.update({
        where: { id },
        data: { author_name: trimmedName, message: trimmedMsg },
    });
    return { success: true, message: "수정되었습니다." };
}

// ----------------------------------------------------------------------
// 8. 방명록 삭제
// ----------------------------------------------------------------------
export async function deleteGuestbookEntry(id: number, password: string) {
    const entry = await prisma.invitation_guestbook.findUnique({ where: { id } });
    if (!entry) return { success: false, message: "해당 메시지를 찾을 수 없습니다." };

    const isMatch = await bcrypt.compare(password, entry.password);
    if (!isMatch) return { success: false, message: "비밀번호가 일치하지 않습니다." };

    await prisma.invitation_guestbook.delete({ where: { id } });
    return { success: true, message: "삭제되었습니다." };
}

// ----------------------------------------------------------------------
// 9. 이용후기 CRUD
// ----------------------------------------------------------------------
const REVIEWS_PER_PAGE = 12;

export async function getReviews(page: number = 1) {
    const skip = (page - 1) * REVIEWS_PER_PAGE;
    const [items, total, stats] = await Promise.all([
        prisma.reviews.findMany({
            // 비밀번호 해시는 브라우저로 보내지 않음
            select: { id: true, author_name: true, content: true, rating: true, created_at: true, admin_reply: true, admin_replied_at: true },
            orderBy: { created_at: "desc" },
            skip,
            take: REVIEWS_PER_PAGE,
        }),
        prisma.reviews.count(),
        prisma.reviews.aggregate({
            where: { rating: { not: null } },
            _avg: { rating: true },
            _count: { rating: true },
        }),
    ]);
    const avg = stats._avg.rating != null ? Math.round(stats._avg.rating * 10) / 10 : null;
    return {
        items,
        total,
        totalPages: Math.ceil(total / REVIEWS_PER_PAGE),
        currentPage: page,
        averageRating: avg,
        ratingCount: stats._count.rating,
    };
}

export async function createReview(formData: FormData) {
    const ip = await getClientIp();
    const { limited, message: limitMsg } = await checkRateLimit("createReview", ip);
    if (limited) return { success: false, message: limitMsg ?? "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요." };

    const author_name = (formData.get("author_name") as string)?.trim();
    const password = formData.get("password") as string;
    const content = (formData.get("content") as string)?.trim();
    const ratingRaw = formData.get("rating") as string | null;

    if (!author_name || author_name.length > 50) {
        return { success: false, message: "닉네임을 입력해 주세요. (50자 이내)" };
    }
    if (!password || password.length < 4 || password.length > 20) {
        return { success: false, message: "비밀번호는 4~20자로 입력해 주세요." };
    }
    if (!content || content.length > 1000) {
        return { success: false, message: "내용을 입력해 주세요. (1000자 이내)" };
    }

    let rating: number | null = null;
    if (ratingRaw) {
        const r = parseInt(ratingRaw, 10);
        if (r >= 1 && r <= 5) rating = r;
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    await prisma.reviews.create({
        data: {
            author_name,
            password: hashedPassword,
            content,
            rating,
        },
    });

    return { success: true, message: "후기가 등록되었습니다." };
}

export async function updateReview(id: number, password: string, author_name: string, content: string, rating: number | null = null) {
    const entry = await prisma.reviews.findUnique({ where: { id } });
    if (!entry) return { success: false, message: "해당 후기를 찾을 수 없습니다." };

    const isMatch = await bcrypt.compare(password, entry.password);
    if (!isMatch) return { success: false, message: "비밀번호가 일치하지 않습니다." };

    const trimmedName = author_name?.trim();
    if (!trimmedName || trimmedName.length > 50) return { success: false, message: "닉네임을 입력해 주세요. (50자 이내)" };

    const trimmedContent = content?.trim();
    if (!trimmedContent || trimmedContent.length > 1000) return { success: false, message: "내용을 입력해 주세요. (1000자 이내)" };

    const validRating = rating != null && rating >= 1 && rating <= 5 ? rating : null;

    await prisma.reviews.update({
        where: { id },
        data: { author_name: trimmedName, content: trimmedContent, rating: validRating },
    });
    return { success: true, message: "수정되었습니다." };
}

export async function deleteReview(id: number, password: string) {
    const entry = await prisma.reviews.findUnique({ where: { id } });
    if (!entry) return { success: false, message: "해당 후기를 찾을 수 없습니다." };

    const isMatch = await bcrypt.compare(password, entry.password);
    if (!isMatch) return { success: false, message: "비밀번호가 일치하지 않습니다." };

    await prisma.reviews.delete({ where: { id } });
    return { success: true, message: "삭제되었습니다." };
}
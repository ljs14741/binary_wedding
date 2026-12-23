"use client";

import { updateInvitation } from "@/app/actions/invitation";
import { useToast } from "@/components/ui/ToastProvider";
import { useState, useEffect, useRef, useMemo } from "react";
import {
    Upload, Calendar, MapPin, Heart, Car, MessageCircle, CreditCard,
    User, Users, ChevronRight, Image as ImageIcon, X, ChevronLeft, Save, Share2, Trash2
} from "lucide-react";
import { processImage } from "@/lib/image";
import Script from "next/script";
import SupportNudge from "@/components/SupportNudge";
import TemplatePicker from "@/components/TemplatePicker";
import ParentMarkSelect from "@/components/ParentMarkSelect";
import FormReveal from "@/components/FormReveal";
import FormSectionNav from "@/components/FormSectionNav";
import BgmPicker from "@/components/BgmPicker";
import { bgmFormError } from "@/lib/bgm";
import ProfilePhotoPicker from "@/components/ProfilePhotoPicker";
import LivePreview from "@/components/LivePreview";
import HeroTextColorPicker from "@/components/HeroTextColorPicker";
import { parseHeroText } from "@/lib/heroText";

/** 상단 바로가기 칩 */
const EDIT_SECTIONS = [
    { id: "sec-design", label: "디자인" },
    { id: "sec-people", label: "신랑·신부" },
    { id: "sec-wedding", label: "예식" },
    { id: "photo-section", label: "사진" },
];

interface EditFormProps {
    initialData: any;
    authPassword: string;
}

export default function EditForm({ initialData, authPassword }: EditFormProps) {
    const { toast } = useToast();
    const [loading, setLoading] = useState(false);
    const [templateType, setTemplateType] = useState<string>(initialData.template_type);
    const [useInterview, setUseInterview] = useState(
        () => (initialData.interviews?.length ?? 0) > 0
    );
    const formRef = useRef<HTMLFormElement>(null);

    // --------------------------------------------------------
    // 1. 사진 상태 관리 (메인, 중간, 갤러리)
    // --------------------------------------------------------
    const [mainFiles, setMainFiles] = useState<File[]>([]);
    const [mainPreviews, setMainPreviews] = useState<string[]>([]);
    const [mainUploadedUrls, setMainUploadedUrls] = useState<string[]>([]);
    const [isMainUploading, setIsMainUploading] = useState(false);
    const mainInputRef = useRef<HTMLInputElement>(null);
    const addMainInputRef = useRef<HTMLInputElement>(null);

    const [middlePreview, setMiddlePreview] = useState<string | null>(null);
    const [middleUploadedUrl, setMiddleUploadedUrl] = useState<string | null>(null);
    const [isMiddleUploading, setIsMiddleUploading] = useState(false);
    const middleInputRef = useRef<HTMLInputElement>(null);

    const [ogPreview, setOgPreview] = useState<string | null>(null);
    const [ogUploadedUrl, setOgUploadedUrl] = useState<string | null>(null);
    const [isOgUploading, setIsOgUploading] = useState(false);
    const ogInputRef = useRef<HTMLInputElement>(null);

    const [galleryFiles, setGalleryFiles] = useState<File[]>([]);
    const [galleryPreviews, setGalleryPreviews] = useState<string[]>([]);
    const [galleryUploadedUrls, setGalleryUploadedUrls] = useState<string[]>([]);
    const [isGalleryUploading, setIsGalleryUploading] = useState(false);
    const galleryInputRef = useRef<HTMLInputElement>(null);
    const addGalleryInputRef = useRef<HTMLInputElement>(null);

    const uploadImageFile = async (file: File): Promise<string> => {
        const fd = new FormData();
        fd.append("file", file);
        const res = await fetch("/api/uploads/image", { method: "POST", body: fd });
        const data = await res.json();
        if (!res.ok || !data?.success || !data?.url) {
            throw new Error(data?.message || "이미지 업로드에 실패했습니다.");
        }
        return data.url as string;
    };
    const uploadGalleryImage = uploadImageFile;

    // 기존 데이터 파싱
    const existingMainPhotos = initialData.main_photo_url ? JSON.parse(initialData.main_photo_url) : [];
    const existingMiddlePhoto = initialData.middle_photo_url;
    const existingOgPhoto = initialData.og_photo_url;
    const existingGalleryPhotos = initialData.gallery || [];

    // [데이터 매핑 헬퍼]
    const getAccount = (side: string) => initialData.accounts?.find((acc: any) => acc.side === side);
    /** 저장된 값이 있으면 접힌 항목을 펼친 채로 시작 */
    const hasValue = (...values: unknown[]) => values.some((v) => typeof v === "string" && v.trim() !== "");
    const hasAccount = (side: string) => !!getAccount(side)?.account_number;
    const hasParents = (side: "groom" | "bride") =>
        hasValue(initialData[`${side}_father`], initialData[`${side}_father_contact`], initialData[`${side}_father_mark`],
                 initialData[`${side}_mother`], initialData[`${side}_mother_contact`], initialData[`${side}_mother_mark`])
        || hasAccount(`${side}_f`) || hasAccount(`${side}_m`);
    const getInterview = (idx: number) => initialData.interviews?.[idx] || { question: "", answer: "" };


    // --------------------------------------------------------
    // 2. 이미지 처리 핸들러 (리사이징 적용)
    // --------------------------------------------------------
    const handleMainChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = e.target.files;
        if (!files || files.length === 0) return;
        if (files.length > 3) toast("메인 슬라이드는 최대 3장입니다. 처음 3장만 적용됩니다.");
        try {
            setIsMainUploading(true);
            const processed = await Promise.all(Array.from(files).slice(0, 3).map(f => processImage(f)));
            const uploadedUrls = await Promise.all(processed.map(f => uploadImageFile(f)));
            updateMainState(processed, uploadedUrls);
        } catch (err) {
            toast(err instanceof Error ? err.message : "이미지 처리 중 문제가 발생했습니다.");
        } finally {
            setIsMainUploading(false);
        }
    };

    const handleMainAppend = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = e.target.files;
        if (!files || files.length === 0) return;
        const toAdd = Math.min(files.length, 3 - mainFiles.length);
        if (toAdd <= 0) { toast("메인 슬라이드는 최대 3장입니다."); e.target.value = ""; return; }
        if (files.length > toAdd) toast(`메인 슬라이드는 최대 3장입니다. 필요한 ${toAdd}장만 적용됩니다.`);
        try {
            setIsMainUploading(true);
            const selected = Array.from(files).slice(0, toAdd);
            const processed = await Promise.all(selected.map(f => processImage(f)));
            const newUrls = await Promise.all(processed.map(f => uploadImageFile(f)));
            updateMainState([...mainFiles, ...processed], [...mainUploadedUrls, ...newUrls]);
        } catch (err) {
            toast(err instanceof Error ? err.message : "이미지 처리 중 문제가 발생했습니다.");
        } finally {
            setIsMainUploading(false);
            e.target.value = "";
        }
    };

    const updateMainState = (files: File[], uploadedUrls: string[]) => {
        setMainFiles(files);
        setMainUploadedUrls(uploadedUrls);
        mainPreviews.forEach(u => URL.revokeObjectURL(u));
        setMainPreviews(files.map(f => URL.createObjectURL(f)));
    };

    const handleMiddleChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
            setIsMiddleUploading(true);
            const processed = await processImage(file);
            if (middlePreview) URL.revokeObjectURL(middlePreview);
            setMiddlePreview(URL.createObjectURL(processed));
            const url = await uploadImageFile(processed);
            setMiddleUploadedUrl(url);
        } catch (err) {
            console.error("이미지 처리 오류:", err);
            toast("이미지 처리 중 문제가 발생했습니다.");
        } finally {
            setIsMiddleUploading(false);
        }
    };

    const handleOgChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
            setIsOgUploading(true);
            const processed = await processImage(file);
            if (ogPreview) URL.revokeObjectURL(ogPreview);
            setOgPreview(URL.createObjectURL(processed));
            const url = await uploadImageFile(processed);
            setOgUploadedUrl(url);
        } catch (err) {
            console.error("이미지 처리 오류:", err);
            toast("이미지 처리 중 문제가 발생했습니다.");
        } finally {
            setIsOgUploading(false);
        }
    };

    const handleGalleryChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = e.target.files;
        if (!files || files.length === 0) return;
        if (files.length > 20) {
            toast("갤러리는 최대 20장입니다. 처음 20장만 적용됩니다.");
        }
        try {
            setIsGalleryUploading(true);
            const processed = await Promise.all(Array.from(files).slice(0, 20).map(f => processImage(f)));
            const uploadedUrls = await Promise.all(processed.map(f => uploadGalleryImage(f)));
            updateGalleryState(processed, uploadedUrls);
        } catch (error) {
            const msg = error instanceof Error ? error.message : "이미지 처리 중 문제가 발생했습니다.";
            toast(msg);
        } finally {
            setIsGalleryUploading(false);
        }
    };

    const handleGalleryAppend = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = e.target.files;
        if (!files || files.length === 0) return;
        const canAdd = 20 - galleryFiles.length;
        if (canAdd <= 0) {
            toast("갤러리는 최대 20장입니다.");
            e.target.value = "";
            return;
        }
        if (files.length > canAdd) {
            toast(`갤러리는 최대 20장입니다. ${canAdd}장만 추가됩니다.`);
        }
        try {
            setIsGalleryUploading(true);
            const toProcess = Array.from(files).slice(0, canAdd);
            const processed = await Promise.all(toProcess.map(f => processImage(f)));
            const uploadedUrls = await Promise.all(processed.map(f => uploadGalleryImage(f)));
            const updatedFiles = [...galleryFiles, ...processed];
            const updatedUrls = [...galleryUploadedUrls, ...uploadedUrls];
            updateGalleryState(updatedFiles, updatedUrls);
            e.target.value = "";
        } catch (error) {
            const msg = error instanceof Error ? error.message : "이미지 처리 중 문제가 발생했습니다.";
            toast(msg);
        } finally {
            setIsGalleryUploading(false);
        }
    };

    const updateGalleryState = (files: File[], uploadedUrls: string[]) => {
        setGalleryFiles(files);
        setGalleryUploadedUrls(uploadedUrls);
        galleryPreviews.forEach(u => URL.revokeObjectURL(u));
        setGalleryPreviews(files.map(f => URL.createObjectURL(f)));
    };

    const moveMainFile = (idx: number, dir: 'left'|'right') => {
        const newFiles = [...mainFiles];
        const newUrls = [...mainUploadedUrls];
        if (dir === 'left' && idx > 0) {
            [newFiles[idx], newFiles[idx-1]] = [newFiles[idx-1], newFiles[idx]];
            [newUrls[idx], newUrls[idx-1]] = [newUrls[idx-1], newUrls[idx]];
        } else if (dir === 'right' && idx < newFiles.length-1) {
            [newFiles[idx], newFiles[idx+1]] = [newFiles[idx+1], newFiles[idx]];
            [newUrls[idx], newUrls[idx+1]] = [newUrls[idx+1], newUrls[idx]];
        }
        updateMainState(newFiles, newUrls);
    };
    const removeMainFile = (idx: number) => updateMainState(
        mainFiles.filter((_, i) => i !== idx),
        mainUploadedUrls.filter((_, i) => i !== idx)
    );
    const clearAllMainFiles = () => updateMainState([], []);

    const clearMiddleFile = () => {
        if (middlePreview) URL.revokeObjectURL(middlePreview);
        setMiddlePreview(null);
        setMiddleUploadedUrl(null);
        if (middleInputRef.current) {
            middleInputRef.current.value = "";
            middleInputRef.current.files = new DataTransfer().files;
        }
    };

    const clearOgFile = () => {
        if (ogPreview) URL.revokeObjectURL(ogPreview);
        setOgPreview(null);
        setOgUploadedUrl(null);
        if (ogInputRef.current) {
            ogInputRef.current.value = "";
            ogInputRef.current.files = new DataTransfer().files;
        }
    };

    const clearAllGalleryFiles = () => updateGalleryState([], []);

    const removeGalleryFile = (idx: number) => updateGalleryState(
        galleryFiles.filter((_, i) => i !== idx),
        galleryUploadedUrls.filter((_, i) => i !== idx)
    );

    const moveGalleryFile = (idx: number, dir: 'left'|'right') => {
        const newFiles = [...galleryFiles];
        const newUrls = [...galleryUploadedUrls];
        if (dir === 'left' && idx > 0) {
            [newFiles[idx], newFiles[idx-1]] = [newFiles[idx-1], newFiles[idx]];
            [newUrls[idx], newUrls[idx-1]] = [newUrls[idx-1], newUrls[idx]];
        } else if (dir === 'right' && idx < newFiles.length-1) {
            [newFiles[idx], newFiles[idx+1]] = [newFiles[idx+1], newFiles[idx]];
            [newUrls[idx], newUrls[idx+1]] = [newUrls[idx+1], newUrls[idx]];
        }
        updateGalleryState(newFiles, newUrls);
    };

    // --------------------------------------------------------
    // 3. 폼 제출 검증
    // --------------------------------------------------------
    const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
        const formData = new FormData(e.currentTarget);
        const address = formData.get("location_address") as string;
        if (!address || address.trim() === "") {
            e.preventDefault();
            toast("주소를 입력해주세요. 주소 검색 버튼을 클릭하여 선택해야 합니다.");
            document.getElementsByName("location_address")[0]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return;
        }
        if (isMainUploading) {
            e.preventDefault();
            toast("메인 사진 업로드가 진행 중입니다. 잠시만 기다려주세요.");
            return;
        }
        if (mainUploadedUrls.length > 0 && mainUploadedUrls.length < 3) {
            e.preventDefault();
            toast(`메인 사진 교체 시 3장을 모두 새로 등록해야 합니다. (현재 ${mainUploadedUrls.length}장)`);
            return;
        }
        if (isGalleryUploading) {
            e.preventDefault();
            toast("갤러리 업로드가 진행 중입니다. 잠시만 기다려주세요.");
            return;
        }
        const bgmError = bgmFormError(formData);
        if (bgmError) {
            e.preventDefault();
            toast(bgmError);
            return;
        }
        if (formData.get("profile_uploading")) {
            e.preventDefault();
            toast("프로필 사진 업로드가 진행 중입니다. 잠시만 기다려주세요.");
            return;
        }
        setLoading(true);
    };

    // 실시간 미리보기 사진: 새로 올린 게 없으면 기존 사진
    const previewImages = useMemo(() => ({
        main: mainPreviews.length > 0 ? mainPreviews : (initialData.main_photo_url ? JSON.parse(initialData.main_photo_url) : []),
        middle: middlePreview ?? initialData.middle_photo_url ?? "",
        gallery: galleryPreviews.length > 0 ? galleryPreviews : (initialData.gallery || []),
    }), [mainPreviews, middlePreview, galleryPreviews, initialData]);

    // 메모리 정리
    useEffect(() => {
        return () => {
            mainPreviews.forEach(u => URL.revokeObjectURL(u));
            galleryPreviews.forEach(u => URL.revokeObjectURL(u));
            if (middlePreview) URL.revokeObjectURL(middlePreview);
            if (ogPreview) URL.revokeObjectURL(ogPreview);
        };
    }, []);

    return (
        // PC: 왼쪽 실시간 미리보기 + 오른쪽 입력 / 모바일: 입력만 (미리보기는 하단 버튼)
        <div className="lg:grid lg:grid-cols-[391px_minmax(0,1fr)] lg:gap-10 xl:gap-16">
        <div className="min-w-0">
        <FormSectionNav sections={EDIT_SECTIONS}/>
        <form ref={formRef} action={updateInvitation} className="space-y-10" onSubmit={handleSubmit}>
            <input type="hidden" name="url_id" value={initialData.url_id} />
            {/* 서버가 저장 전에 비밀번호를 다시 확인함 */}
            <input type="hidden" name="_auth_password" value={authPassword} />
            <Script src="//t1.daumcdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js" strategy="afterInteractive" />

            {/* 디자인 선택 */}
            <div id="sec-design" className="form-anchor space-y-10">
            <div data-preview="main">
                <TemplatePicker defaultValue={initialData.template_type} onChange={setTemplateType}/>
            </div>

            {/* 웨딩홈피 프로필 사진 (선택) - 템플릿 바꿔도 올린 사진 유지하려고 숨기기만 함 */}
            <div data-preview="people" className={templateType === "minihompy" ? "" : "hidden"}>
                <ProfilePhotoPicker defaultGroom={initialData.groom_photo_url} defaultBride={initialData.bride_photo_url}/>
            </div>

            {/* 배경음악 */}
            <BgmPicker defaultValue={initialData.bgm_url}/>
            </div>

            {/* 🤵‍♂️ 신랑 정보 */}
            <section id="sec-people" className="form-anchor bg-white p-8 md:p-10 rounded-[2.5rem] shadow-xl border border-white ring-1 ring-slate-100">
                <h3 className="text-xl font-bold mb-8 flex items-center gap-3 text-slate-800 border-b pb-4">
                    <span className="w-10 h-10 rounded-2xl bg-blue-50 text-blue-500 flex items-center justify-center shadow-sm">🤵‍♂️</span><span className="flex-1">신랑 측 정보</span>
                </h3>
                <div className="space-y-8">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <InputGroup label="신랑 성함" name="groom_name" defaultValue={initialData.groom_name} required icon={<User size={16}/>}/>
                        <PhoneInput label="신랑 연락처" name="groom_contact" defaultValue={initialData.groom_contact} required icon={<MessageCircle size={16}/>}/>
                    </div>
                    <FormReveal label="신랑 계좌 추가" hint="축의금 받을 계좌" defaultOpen={hasAccount("groom")}>
                        <AccountGroup label="신랑 계좌" bankName="account_groom_bank" accountNum="account_groom_num" defaultBank={getAccount("groom")?.bank_name} defaultNum={getAccount("groom")?.account_number} />
                    </FormReveal>
                    <FormReveal label="부모님 정보 추가" hint="성함·연락처·계좌·호칭" defaultOpen={hasParents("groom")}>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <InputGroup label="아버지 성함" name="groom_father" defaultValue={initialData.groom_father} icon={<Users size={16}/>}/>
                        <PhoneInput label="아버지 연락처" name="groom_father_contact" defaultValue={initialData.groom_father_contact} icon={<MessageCircle size={16}/>}/>
                    </div>
                    <ParentMarkSelect name="groom_father_mark" defaultValue={initialData.groom_father_mark}/>
                    <AccountGroup label="아버지 계좌" bankName="account_groom_f_bank" accountNum="account_groom_f_num" defaultBank={getAccount("groom_f")?.bank_name} defaultNum={getAccount("groom_f")?.account_number} />
                    <div className="h-px bg-slate-100 my-4"/>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <InputGroup label="어머니 성함" name="groom_mother" defaultValue={initialData.groom_mother} icon={<Users size={16}/>}/>
                        <PhoneInput label="어머니 연락처" name="groom_mother_contact" defaultValue={initialData.groom_mother_contact} icon={<MessageCircle size={16}/>}/>
                    </div>
                    <ParentMarkSelect name="groom_mother_mark" defaultValue={initialData.groom_mother_mark}/>
                    <AccountGroup label="어머니 계좌" bankName="account_groom_m_bank" accountNum="account_groom_m_num" defaultBank={getAccount("groom_m")?.bank_name} defaultNum={getAccount("groom_m")?.account_number} />
                    <div className="h-px bg-slate-100 my-4"/>
                    {/* 호칭은 부모님 성함 뒤에 "○○·○○의 장남"으로 붙어서 부모님 정보와 같이 둠 */}
                    <div data-preview="people" className="space-y-2">
                        <OrderSelectGroup label="신랑 호칭" name="groom_order" options={["아들", "장남", "차남", "삼남", "사남", "외아들", "막내아들"]} defaultValue={initialData.groom_order} icon={<Users size={16}/>}/>
                        <p className="text-[11px] text-slate-400 ml-1">부모님 성함 뒤에 ‘○○ · ○○의 장남’처럼 붙어요.</p>
                    </div>
                    </FormReveal>
                </div>
            </section>

            {/* 👰‍♀️ 신부 정보 */}
            <section className="bg-white p-8 md:p-10 rounded-[2.5rem] shadow-xl border border-white ring-1 ring-slate-100">
                <h3 className="text-xl font-bold mb-8 flex items-center gap-3 text-slate-800 border-b pb-4">
                    <span className="w-10 h-10 rounded-2xl bg-rose-50 text-rose-500 flex items-center justify-center shadow-sm">👰‍♀️</span><span className="flex-1">신부 측 정보</span>
                </h3>
                <div className="space-y-8">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <InputGroup label="신부 성함" name="bride_name" defaultValue={initialData.bride_name} required icon={<User size={16}/>}/>
                        <PhoneInput label="신부 연락처" name="bride_contact" defaultValue={initialData.bride_contact} required icon={<MessageCircle size={16}/>}/>
                    </div>
                    <FormReveal label="신부 계좌 추가" hint="축의금 받을 계좌" defaultOpen={hasAccount("bride")}>
                        <AccountGroup label="신부 계좌" bankName="account_bride_bank" accountNum="account_bride_num" defaultBank={getAccount("bride")?.bank_name} defaultNum={getAccount("bride")?.account_number} />
                    </FormReveal>
                    <FormReveal label="부모님 정보 추가" hint="성함·연락처·계좌·호칭" defaultOpen={hasParents("bride")}>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <InputGroup label="아버지 성함" name="bride_father" defaultValue={initialData.bride_father} icon={<Users size={16}/>}/>
                        <PhoneInput label="아버지 연락처" name="bride_father_contact" defaultValue={initialData.bride_father_contact} icon={<MessageCircle size={16}/>}/>
                    </div>
                    <ParentMarkSelect name="bride_father_mark" defaultValue={initialData.bride_father_mark}/>
                    <AccountGroup label="아버지 계좌" bankName="account_bride_f_bank" accountNum="account_bride_f_num" defaultBank={getAccount("bride_f")?.bank_name} defaultNum={getAccount("bride_f")?.account_number} />
                    <div className="h-px bg-slate-100 my-4"/>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <InputGroup label="어머니 성함" name="bride_mother" defaultValue={initialData.bride_mother} icon={<Users size={16}/>}/>
                        <PhoneInput label="어머니 연락처" name="bride_mother_contact" defaultValue={initialData.bride_mother_contact} icon={<MessageCircle size={16}/>}/>
                    </div>
                    <ParentMarkSelect name="bride_mother_mark" defaultValue={initialData.bride_mother_mark}/>
                    <AccountGroup label="어머니 계좌" bankName="account_bride_m_bank" accountNum="account_bride_m_num" defaultBank={getAccount("bride_m")?.bank_name} defaultNum={getAccount("bride_m")?.account_number} />
                    <div className="h-px bg-slate-100 my-4"/>
                    {/* 호칭은 부모님 성함 뒤에 "○○·○○의 장남"으로 붙어서 부모님 정보와 같이 둠 */}
                    <div data-preview="people" className="space-y-2">
                        <OrderSelectGroup label="신부 호칭" name="bride_order" options={["딸", "장녀", "차녀", "삼녀", "사녀", "외동딸", "막내딸"]} defaultValue={initialData.bride_order} icon={<Users size={16}/>}/>
                        <p className="text-[11px] text-slate-400 ml-1">부모님 성함 뒤에 ‘○○ · ○○의 장남’처럼 붙어요.</p>
                    </div>
                    </FormReveal>
                </div>
            </section>

            {/* 📅 예식 및 초대글 */}
            <section id="sec-wedding" className="form-anchor bg-white p-8 md:p-10 rounded-[2.5rem] shadow-xl border border-white ring-1 ring-slate-100">
                <h3 className="text-xl font-bold mb-8 flex items-center gap-3 text-slate-800 border-b pb-4">
                    <span className="w-10 h-10 rounded-2xl bg-amber-50 text-amber-500 flex items-center justify-center shadow-sm">📅</span><span className="flex-1">예식 및 초대글</span>
                </h3>
                <div className="space-y-6">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <InputGroup label="예식 일시" name="wedding_date" type="datetime-local" defaultValue={initialData.wedding_date} required />
                        <InputGroup label="예식장 이름" name="location_name" defaultValue={initialData.location_name} required icon={<Heart size={16}/>}/>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <InputGroup label="상세 홀 이름" name="location_detail" defaultValue={initialData.location_detail} icon={<MapPin size={16}/>}/>
                        <div className="space-y-2">
                            <label className="block text-sm font-bold text-slate-700 ml-1">주소 (지도 표시용) <span className="text-rose-500">*</span></label>
                            <input
                                required name="location_address" readOnly defaultValue={initialData.location_address}
                                onClick={() => {
                                    new (window as any).daum.Postcode({
                                        oncomplete: function (data: any) {
                                            const fullAddr = data.userSelectedType === 'R' ? data.roadAddress : data.jibunAddress;
                                            (document.getElementsByName("location_address")[0] as HTMLInputElement).value = fullAddr;
                                        }
                                    }).open();
                                }}
                                className="w-full px-5 py-4 rounded-2xl border border-slate-200 cursor-pointer bg-slate-50 text-sm font-medium text-slate-800 outline-none hover:bg-white transition-all"
                            />
                        </div>
                    </div>
                    <div className="space-y-2">
                        <label className="block text-sm font-bold text-slate-700 ml-1">초대 문구</label>
                        <textarea name="welcome_msg" rows={6} defaultValue={initialData.welcome_msg} className="w-full px-5 py-4 rounded-2xl border border-slate-200 bg-slate-50 text-sm leading-relaxed text-slate-800 outline-none focus:ring-1 focus:ring-slate-800 resize-none"/>
                    </div>
                    <div className="pt-6 border-t border-slate-100 space-y-3">
                        <FormReveal label="교통 안내 추가" hint="지하철·버스·주차" defaultOpen={hasValue(initialData.transport_subway, initialData.transport_bus, initialData.transport_parking)}>
                            <h4 className="font-bold text-base text-slate-800 flex items-center gap-2"><Car size={18} className="text-slate-400"/> 오시는 길 안내</h4>
                            <TextAreaGroup label="지하철 안내" name="transport_subway" defaultValue={initialData.transport_subway}/>
                            <TextAreaGroup label="버스 안내" name="transport_bus" defaultValue={initialData.transport_bus}/>
                            <TextAreaGroup label="주차 안내" name="transport_parking" defaultValue={initialData.transport_parking}/>
                        </FormReveal>
                        <FormReveal label="안내사항 추가" hint="식사 장소, 화환 사양 등" defaultOpen={hasValue(initialData.notice)}>
                            <TextAreaGroup label="안내사항" name="notice" defaultValue={initialData.notice} rows={3}
                                           placeholder={"예: 식사는 2층 연회장에서 진행됩니다.\n화환은 정중히 사양합니다."}/>
                        </FormReveal>
                    </div>
                </div>
            </section>

            {/* 🎤 인터뷰 섹션 */}
            <section data-preview="interview" className="bg-white p-8 md:p-10 rounded-[2.5rem] shadow-xl border border-white ring-1 ring-slate-100">
                <h3 className="text-xl font-bold mb-4 flex items-center gap-3 text-slate-800 border-b pb-4">
                    <span className="w-10 h-10 rounded-2xl bg-purple-50 text-purple-500 flex items-center justify-center shadow-sm">🎤</span>
                    <span className="flex-1 flex items-center gap-2 flex-wrap">
                        신랑신부 인터뷰
                        <span className="text-[11px] text-slate-400 bg-slate-100 px-2 py-1 rounded-full font-bold">선택</span>
                    </span>
                    <button
                        type="button"
                        role="switch"
                        aria-checked={useInterview}
                        aria-label="신랑신부 인터뷰 사용"
                        onClick={() => setUseInterview((v) => !v)}
                        className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors ${useInterview ? "bg-purple-500" : "bg-slate-200"}`}
                    >
                        <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${useInterview ? "translate-x-6" : "translate-x-1"}`} />
                    </button>
                </h3>
                <p className="text-xs text-slate-500 mb-6">
                    {useInterview
                        ? "질문과 답변을 수정할 수 있습니다. 저장하면 청첩장에 반영됩니다."
                        : "사용 안 함으로 두고 저장하면 청첩장에서 인터뷰가 삭제됩니다."}
                </p>
                {useInterview && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        {[1, 2].map((num, idx) => (
                            <div key={num} className="bg-slate-50 p-6 rounded-[1.5rem] space-y-3 border border-slate-100">
                                <label className="text-xs font-bold text-slate-400 uppercase tracking-wider block">질문 0{num}</label>
                                <input name={`interview_q${num}`} defaultValue={getInterview(idx).question} placeholder="질문을 입력하세요" className="w-full bg-white px-3 py-2 rounded-xl border border-slate-200 font-bold text-slate-800 focus:outline-none focus:ring-1 focus:ring-purple-200 transition-colors"/>
                                <label className="text-xs font-bold text-slate-400 uppercase tracking-wider block">답변</label>
                                <textarea name={`interview_a${num}`} rows={3} defaultValue={getInterview(idx).answer} placeholder="답변을 입력하세요" className="w-full bg-white p-3 rounded-xl border border-slate-200 text-sm resize-none focus:outline-none focus:ring-1 focus:ring-purple-200"/>
                            </div>
                        ))}
                    </div>
                )}
            </section>

            {/* 📷 사진 수정 섹션 */}
            <section id="photo-section" className="form-anchor bg-white p-8 md:p-10 rounded-[2.5rem] shadow-xl border border-white ring-1 ring-slate-100">
                <h3 className="text-xl font-bold mb-8 flex items-center gap-3 text-slate-800 border-b pb-4">
                    <span className="w-10 h-10 rounded-2xl bg-green-50 text-green-500 flex items-center justify-center shadow-sm">📷</span><span className="flex-1">사진 수정</span>
                </h3>
                <p className="-mt-4 mb-8 text-xs text-slate-500 bg-slate-50 rounded-xl px-4 py-3">사진을 바꿀 때만 새로 올리면 돼요. 1장당 15MB까지, 올릴 때 자동으로 용량을 줄여요.</p>
                <div className="space-y-12">
                    <div data-preview="main" className="space-y-4">
                        <div className="flex items-center justify-between flex-wrap gap-2">
                            <label className="text-base font-bold text-slate-700">메인 슬라이드 사진 <span className="text-rose-500 text-sm">(3장 필수)</span></label>
                            <div className="flex items-center gap-2">
                                {mainPreviews.length === 0 ? <span className="text-[11px] text-blue-500 bg-blue-50 px-2 py-1 rounded-full font-bold">기존 유지 중</span> : <span className="text-[11px] text-rose-500 bg-rose-50 px-2 py-1 rounded-full font-bold">변경 모드</span>}
                                {mainPreviews.length > 0 && (
                                    <button type="button" onClick={clearAllMainFiles} className="text-[11px] text-rose-500 bg-rose-50 px-2 py-1 rounded-full font-bold hover:bg-rose-100 flex items-center gap-1">
                                        <Trash2 size={12}/> 전부 삭제
                                    </button>
                                )}
                            </div>
                        </div>
                        <p className="text-xs text-slate-500">권장: 9:16 세로 비율 · 화살표로 순서 변경</p>
                        <HeroTextColorPicker defaultValue={parseHeroText(initialData.hero_text_color)}
                                             visible={templateType === "type1"} suggestFrom={mainPreviews[0]}/>
                        {mainPreviews.length === 0 && existingMainPhotos.length > 0 && (
                            <div className="grid grid-cols-3 gap-3 p-4 bg-slate-50 rounded-2xl border">
                                {existingMainPhotos.map((src: string, i: number) => (
                                    <div key={i} className="relative aspect-[9/16] rounded-xl overflow-hidden border shadow-sm">
                                        <img src={src} className="w-full h-full object-cover" alt="current" />
                                        <div className="absolute top-2 left-2 bg-black/60 text-white text-[10px] px-2 py-1 rounded-full font-bold">기존 {i+1}</div>
                                    </div>
                                ))}
                            </div>
                        )}
                        <div className="group relative border-2 border-dashed border-slate-200 rounded-3xl min-h-[280px] flex flex-col items-center justify-center p-4 hover:bg-slate-50 transition-all overflow-hidden">
                            {mainPreviews.length > 0 ? (
                                <div className="absolute inset-0 z-10 bg-white flex items-center justify-center p-4 overflow-auto">
                                    <div className="grid grid-cols-3 gap-4 w-full max-w-2xl">
                                        {mainPreviews.map((src, idx) => (
                                            <div key={idx} className="relative aspect-[9/16] rounded-2xl overflow-hidden border shadow-lg group/item min-w-0">
                                                <img src={src} className="w-full h-full object-cover" alt="new"/>
                                                <div className="absolute bottom-0 inset-x-0 bg-black/60 p-2 flex justify-between items-center opacity-0 group-hover/item:opacity-100 transition-opacity z-20">
                                                    <button type="button" onClick={() => moveMainFile(idx, 'left')} disabled={idx === 0} className="p-1 text-white hover:bg-white/20 rounded-full"><ChevronLeft size={16}/></button>
                                                    <button type="button" onClick={() => removeMainFile(idx)} className="p-1 text-rose-400 hover:bg-white/20 rounded-full"><X size={16}/></button>
                                                    <button type="button" onClick={() => moveMainFile(idx, 'right')} disabled={idx === mainPreviews.length-1} className="p-1 text-white hover:bg-white/20 rounded-full"><ChevronRight size={16}/></button>
                                                </div>
                                            </div>
                                        ))}
                                        {mainFiles.length < 3 && <div className="aspect-[9/16] rounded-2xl border-2 border-dashed border-slate-200 flex flex-col items-center justify-center text-slate-300 gap-2 cursor-pointer min-w-0" onClick={() => addMainInputRef.current?.click()}><Upload size={24}/><span className="text-xs font-bold">추가</span></div>}
                                    </div>
                                </div>
                            ) : (
                                <div className="text-center space-y-1">
                                    <Upload size={24} className="mx-auto text-slate-300 mb-2"/>
                                    <p className="text-xs text-slate-400 font-bold text-center">사진을 교체하려면 클릭 (3장 필수)</p>
                                    <p className="text-[11px] text-slate-400">권장: 9:16 세로 비율</p>
                                </div>
                            )}
                            <input ref={mainInputRef} type="file" multiple accept="image/*" onChange={handleMainChange} className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-20" />
                            <input ref={addMainInputRef} type="file" accept="image/*" multiple className="hidden" onChange={handleMainAppend} />
                        </div>
                        {mainUploadedUrls.map((url, idx) => (
                            <input key={`main-${idx}`} type="hidden" name="mainImageUrls" value={url} />
                        ))}
                        {isMainUploading && <p className="text-[11px] text-blue-500 text-center">메인 사진 업로드 중입니다...</p>}
                    </div>

                    <div data-preview="middle" className="space-y-4">
                        <div className="flex items-center justify-between flex-wrap gap-2">
                            <label className="text-base font-bold text-slate-700">초대장 대표 사진 <span className="text-rose-500 text-sm">(1장 필수)</span></label>
                            {middlePreview && (
                                <button type="button" onClick={clearMiddleFile} className="text-[11px] text-rose-500 bg-rose-50 px-2 py-1 rounded-full font-bold hover:bg-rose-100 flex items-center gap-1">
                                    <Trash2 size={12}/> 삭제
                                </button>
                            )}
                        </div>
                        <p className="text-xs text-slate-500">권장: 1:1 정사각형</p>
                        {!middlePreview && existingMiddlePhoto && (
                            <div className="flex justify-center p-4 bg-slate-50 rounded-2xl border mb-4 shadow-inner">
                                <img src={existingMiddlePhoto} className="w-40 h-40 rounded-xl object-cover shadow-md" alt="current middle" />
                            </div>
                        )}
                        <div className="group relative border-2 border-dashed border-slate-200 rounded-3xl min-h-[240px] flex flex-col items-center justify-center p-4 hover:bg-slate-50 transition-all overflow-hidden">
                            {middlePreview ? (
                                <>
                                    <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2">
                                        <img src={middlePreview} className="w-40 h-40 rounded-xl object-cover shadow-lg" alt="new middle"/>
                                        <p className="text-xs text-slate-500">클릭하면 변경</p>
                                    </div>
                                    <button type="button" onClick={clearMiddleFile} className="absolute bottom-4 right-4 z-30 text-[11px] text-rose-500 bg-rose-50 px-2 py-1 rounded-full font-bold hover:bg-rose-100">
                                        삭제
                                    </button>
                                </>
                            ) : <ImageIcon size={24} className="text-slate-300" />}
                            <input ref={middleInputRef} type="file" accept="image/*" onChange={handleMiddleChange} className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-20"/>
                        </div>
                        {middleUploadedUrl && <input type="hidden" name="middleImageUrl" value={middleUploadedUrl} />}
                        {isMiddleUploading && <p className="text-[11px] text-blue-500 text-center">대표 사진 업로드 중입니다...</p>}
                    </div>

                    <FormReveal label="카톡 공유 이미지" hint="안 하면 대표 사진" defaultOpen={!!existingOgPhoto}>
                    <div className="space-y-4">
                        <div className="flex items-center justify-between flex-wrap gap-2">
                            <div className="flex items-center gap-2">
                                <Share2 size={18} className="text-slate-500" />
                                <label className="text-base font-bold text-slate-700">카톡 공유용 이미지</label>
                                <span className="text-[11px] text-slate-400 bg-slate-100 px-2 py-1 rounded-full font-bold">선택</span>
                            </div>
                            {ogPreview && (
                                <button type="button" onClick={clearOgFile} className="text-[11px] text-rose-500 bg-rose-50 px-2 py-1 rounded-full font-bold hover:bg-rose-100 flex items-center gap-1">
                                    <Trash2 size={12}/> 삭제
                                </button>
                            )}
                        </div>
                        <p className="text-xs text-slate-500 leading-relaxed">
                            카카오톡으로 공유할 때 보이는 이미지예요. 따로 올리지 않으면 대표 사진이 쓰여요.
                        </p>
                        {!ogPreview && existingOgPhoto && (
                            <div className="flex justify-center p-4 bg-slate-50 rounded-2xl border mb-2 shadow-inner">
                                <img src={existingOgPhoto} className="w-40 h-40 rounded-xl object-cover shadow-md" alt="current og" />
                            </div>
                        )}
                        <div className="group relative border-2 border-dashed border-slate-200 rounded-3xl min-h-[280px] flex flex-col items-center justify-center p-4 hover:bg-slate-50 transition-all cursor-pointer overflow-hidden">
                            {ogPreview ? (
                                <div className="absolute inset-0 z-10 bg-white flex items-center justify-center p-4">
                                    <div className="relative w-full max-w-[200px] h-full rounded-2xl overflow-hidden border border-slate-100 shadow-sm aspect-square">
                                        <img src={ogPreview} className="w-full h-full object-cover" alt="new og"/>
                                    </div>
                                    <div className="absolute inset-0 bg-black/50 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
                                        <p className="bg-white px-4 py-2 rounded-full text-sm font-bold shadow-lg text-slate-800"><ImageIcon size={16} className="inline mr-1"/> 클릭하면 변경</p>
                                    </div>
                                </div>
                            ) : (
                                <div className="flex flex-col items-center gap-3 py-6">
                                    <div className="w-12 h-12 bg-amber-50 text-amber-500 rounded-full flex items-center justify-center mb-2 group-hover:scale-110 transition-transform"><ImageIcon size={20}/></div>
                                    <div className="text-xs text-slate-400 space-y-1 text-center">
                                        <p className="font-bold text-slate-500">권장: 1:1 정사각형</p>
                                    </div>
                                </div>
                            )}
                            <input ref={ogInputRef} type="file" accept="image/*" onChange={handleOgChange} className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-20"/>
                        </div>
                        {ogUploadedUrl && <input type="hidden" name="ogImageUrl" value={ogUploadedUrl} />}
                        {isOgUploading && <p className="text-[11px] text-blue-500 text-center">카톡 공유용 이미지 업로드 중입니다...</p>}
                    </div>
                    </FormReveal>

                    <div data-preview="gallery" className="space-y-4">
                        <div className="flex items-center justify-between flex-wrap gap-2">
                            <label className="text-base font-bold text-slate-700">웨딩 갤러리 <span className="text-rose-500 text-sm">(1~20장)</span></label>
                            <div className="flex items-center gap-2">
                                {galleryPreviews.length === 0 ? <span className="text-[11px] text-blue-500 bg-blue-50 px-2 py-1 rounded-full font-bold">기존 유지 중</span> : <span className="text-[11px] text-rose-500 bg-rose-50 px-2 py-1 rounded-full font-bold">교체됨</span>}
                                {galleryPreviews.length > 0 && (
                                    <button type="button" onClick={clearAllGalleryFiles} className="text-[11px] text-rose-500 bg-rose-50 px-2 py-1 rounded-full font-bold hover:bg-rose-100 flex items-center gap-1">
                                        <Trash2 size={12}/> 전부 삭제
                                    </button>
                                )}
                            </div>
                        </div>
                        <p className="text-xs text-slate-500">권장: 1:1 정사각형 · 화살표로 순서 변경</p>
                        {galleryPreviews.length === 0 && existingGalleryPhotos.length > 0 && (
                            <div className="flex gap-2 overflow-x-auto p-4 bg-slate-50 rounded-2xl border shadow-inner">
                                {existingGalleryPhotos.map((src: string, i: number) => (
                                    <div key={i} className="w-20 h-20 shrink-0 rounded-lg overflow-hidden border shadow-sm">
                                        <img src={src} className="w-full h-full object-cover" alt="current gallery" />
                                    </div>
                                ))}
                            </div>
                        )}
                        <div className="group relative border-2 border-dashed border-slate-200 rounded-3xl min-h-[280px] flex flex-col items-center justify-center p-4 hover:bg-slate-50 transition-all overflow-hidden">
                            {galleryPreviews.length > 0 ? (
                                <div className="grid grid-cols-4 gap-2 w-full h-full p-2">
                                    {galleryPreviews.map((src, i) => (
                                        <div key={i} className="relative aspect-square rounded-lg overflow-hidden border shadow-md group/item">
                                            <img src={src} className="w-full h-full object-cover" alt="new gallery"/>
                                            <div className="absolute bottom-0 inset-x-0 bg-black/60 p-1 flex justify-between opacity-0 group-hover/item:opacity-100 transition-opacity">
                                                <button type="button" onClick={() => moveGalleryFile(i, 'left')} disabled={i === 0} className="text-white p-0.5"><ChevronLeft size={14}/></button>
                                                <button type="button" onClick={() => removeGalleryFile(i)} className="text-rose-400 p-0.5"><X size={14}/></button>
                                                <button type="button" onClick={() => moveGalleryFile(i, 'right')} disabled={i === galleryFiles.length-1} className="text-white p-0.5"><ChevronRight size={14}/></button>
                                            </div>
                                        </div>
                                    ))}
                                    {galleryFiles.length < 20 && <div onClick={() => addGalleryInputRef.current?.click()} className="aspect-square border-2 border-dashed rounded-lg flex items-center justify-center text-slate-300 cursor-pointer hover:bg-slate-100"><Upload size={16}/></div>}
                                </div>
                            ) : (
                                <div className="text-center space-y-1">
                                    <Upload size={24} className="mx-auto text-slate-300"/>
                                    <p className="text-xs text-slate-400 font-bold">갤러리 사진 교체 시 클릭</p>
                                    <p className="text-[11px] text-slate-400">권장: 1:1 정사각형</p>
                                </div>
                            )}
                            <input ref={galleryInputRef} type="file" multiple accept="image/*" onChange={handleGalleryChange} className={`absolute inset-0 w-full h-full cursor-pointer opacity-0 ${galleryPreviews.length > 0 ? 'hidden' : 'block z-20'}`} />
                            <input ref={addGalleryInputRef} type="file" multiple accept="image/*" className="hidden" onChange={handleGalleryAppend} />
                        </div>
                        {galleryUploadedUrls.map((url, idx) => (
                            <input key={`${url}-${idx}`} type="hidden" name="galleryImageUrls" value={url} />
                        ))}
                        {isGalleryUploading && (
                            <p className="text-[11px] text-blue-500 text-center">갤러리 사진 업로드 중입니다...</p>
                        )}
                    </div>
                </div>
            </section>

            <div className="pt-6 pb-8">
                <button type="submit" disabled={loading || isGalleryUploading} className="w-full py-6 bg-blue-600 text-white rounded-3xl font-bold text-xl shadow-2xl hover:bg-blue-700 transition-all flex justify-center items-center gap-3 active:scale-[0.98] disabled:opacity-50">
                    {loading ? <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin"/> : <><Save size={20} /> 수정 완료하기</>}
                </button>
            </div>
        </form>

        <div className="pb-20">
            <SupportNudge />
        </div>
        </div>

        <LivePreview formRef={formRef} images={previewImages}/>
        </div>
    );
}

// ----------------------------------------------------------------------
// 재사용 하위 컴포넌트 (누락 없이 완벽 포함)
// ----------------------------------------------------------------------

function InputGroup({ label, name, defaultValue, required = false, type = "text", icon }: any) {
    return (
        <div className="space-y-2 group">
            <label className="block text-sm font-bold text-slate-700 ml-1 flex items-center gap-2">
                {icon && <span className="text-slate-400 group-focus-within:text-slate-800 transition-colors">{icon}</span>}
                {label} {required && <span className="text-rose-500">*</span>}
            </label>
            <input required={required} name={name} type={type} defaultValue={defaultValue} className="w-full px-5 py-4 rounded-2xl border border-slate-200 focus:border-slate-800 focus:ring-1 focus:ring-slate-800 outline-none bg-slate-50 text-sm font-medium text-slate-800 transition-all" />
        </div>
    );
}

function OrderSelectGroup({ label, name, options, defaultValue, icon }: any) {
    const isCustom = defaultValue && !options.includes(defaultValue);
    const [selected, setSelected] = useState(isCustom ? "직접입력" : (defaultValue || options[0] || ""));
    const [customValue, setCustomValue] = useState(isCustom ? (defaultValue || "") : "");
    const finalValue = selected === "직접입력" ? customValue : selected;
    return (
        <div className="space-y-2 group">
            <label className="block text-sm font-bold text-slate-700 ml-1 flex items-center gap-2">
                {icon && <span className="text-slate-400 group-focus-within:text-slate-800 transition-colors">{icon}</span>}
                {label}
            </label>
            <input type="hidden" name={name} value={finalValue} />
            <select
                value={selected}
                onChange={e => setSelected(e.target.value)}
                className="w-full px-5 py-4 rounded-2xl border border-slate-200 focus:border-slate-800 focus:ring-1 focus:ring-slate-800 outline-none bg-slate-50 text-sm font-medium text-slate-800 transition-all"
            >
                {options.map((opt: string) => <option key={opt} value={opt}>{opt}</option>)}
                <option value="직접입력">직접입력</option>
            </select>
            {selected === "직접입력" && (
                <input
                    type="text"
                    value={customValue}
                    onChange={e => setCustomValue(e.target.value)}
                    placeholder="직접 입력해주세요"
                    className="w-full px-5 py-4 rounded-2xl border border-slate-200 focus:border-slate-800 focus:ring-1 focus:ring-slate-800 outline-none bg-slate-50 text-sm font-medium text-slate-800 placeholder:text-slate-400 transition-all"
                />
            )}
        </div>
    );
}

function PhoneInput({label, name, defaultValue = "", required = false, icon}: any) {
    const [value, setValue] = useState(defaultValue);
    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const raw = e.target.value.replace(/[^0-9]/g, '');
        let formatted = raw;
        if (raw.length > 3 && raw.length <= 7) formatted = `${raw.slice(0, 3)}-${raw.slice(3)}`;
        else if (raw.length > 7) formatted = `${raw.slice(0, 3)}-${raw.slice(3, 7)}-${raw.slice(7, 11)}`;
        setValue(formatted);
    };
    return (
        <div className="space-y-2 group">
            <label className="block text-sm font-bold text-slate-700 ml-1 flex items-center gap-2">
                {icon && <span className="text-slate-400 group-focus-within:text-slate-800 transition-colors">{icon}</span>}
                {label} {required && <span className="text-rose-500">*</span>}
            </label>
            <input required={required} name={name} type="tel" value={value} onChange={handleChange} maxLength={13} className="w-full px-5 py-4 rounded-2xl border border-slate-200 focus:border-slate-800 outline-none bg-slate-50 text-sm font-medium text-slate-800" />
        </div>
    );
}

function TextAreaGroup({ label, name, defaultValue, rows = 2, placeholder }: any) {
    return (
        <div className="space-y-2">
            <label className="block text-sm font-bold text-slate-700 ml-1">{label}</label>
            <textarea name={name} rows={rows} defaultValue={defaultValue} placeholder={placeholder} className="w-full px-5 py-4 rounded-2xl border border-slate-200 bg-slate-50 text-sm resize-none text-slate-800 focus:ring-1 focus:ring-slate-800 outline-none transition-all" />
        </div>
    );
}

function AccountGroup({ label, bankName, accountNum, defaultBank, defaultNum }: any) {
    return (
        <div className="bg-slate-50 p-5 rounded-[1.5rem] space-y-3 border border-slate-100">
            <label className="text-xs font-bold text-slate-500 flex items-center gap-2 tracking-wider uppercase"><CreditCard size={14}/> {label}</label>
            <div className="grid grid-cols-3 gap-3">
                <input name={bankName} defaultValue={defaultBank} placeholder="은행명" className="col-span-1 px-4 py-3 rounded-xl border border-slate-200 bg-white text-sm text-center font-bold outline-none focus:ring-1 focus:ring-slate-800" />
                <input name={accountNum} defaultValue={defaultNum} placeholder="계좌번호 (-포함)" className="col-span-2 px-4 py-3 rounded-xl border border-slate-200 bg-white text-sm font-bold outline-none focus:ring-1 focus:ring-slate-800" />
            </div>
            <p className="text-[11px] text-slate-400 ml-1">입력한 그대로 청첩장에 보여요. <span className="whitespace-nowrap">예: 123-456-7890</span></p>
        </div>
    );
}
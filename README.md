# 무료 청첩장 (binary_wedding)
가입·결제 없이 모바일 청첩장을 만들고 공유하는 사이트. 방명록·계좌·인터뷰·배경음악·후기·후원 포함. · https://wedding.binaryworld.kr

## 실행
- 필요: Node 22, 로컬 MySQL 의 `wedding` DB
- 설정: 프로젝트 루트 `.env` 에 `DATABASE_URL`, (선택) `NEXT_PUBLIC_SITE_URL`·`ADMIN_SECRET`·`CRON_SECRET` (값은 여기 안 적음)
```bash
npm install
npx prisma generate
npx prisma migrate deploy   # 스키마 바꿀 땐 npx prisma migrate dev
npm run dev                 # http://localhost:3000
npm run lint && npm run build
```

## 배포
master 에 push → Jenkins `binaryworld-wedding` 잡이 Dockerfile 로 이미지 빌드 → `/home/binary/binaryworld/infra/docker-compose.yml` 의 `wedding` 서비스(컨테이너 `wedding-app`, 포트 3000) 재시작. **push = 바로 실서비스 반영.**
- 올린 사진·음악은 서버 `/home/binary/binaryworld/wedding/uploads` 에 저장되고, Caddy 가 `/uploads/*` 를 직접 서빙함
- 운영 비밀값은 서버 `/home/binary/binaryworld/infra/.env` → compose → 환경변수
- `vercel.json` 은 예전 Vercel 배포 흔적. 지금은 Vercel 을 안 씀

## 폴더 지도
| 기능 | 주소 | 코드 |
|---|---|---|
| 첫 화면 | `/` | `app/page.tsx` |
| 청첩장 만들기 | `/make` | `app/make/page.tsx` · `components/EditForm.tsx`·`LivePreview.tsx`·`TemplatePicker.tsx` |
| 내 청첩장 찾기·수정·삭제 | `/check` `/edit/{id}` | `app/check/` · `app/edit/` · `components/EditFormGuard.tsx` |
| 청첩장 공개 화면 | `/{cardId}` | `app/[cardId]/` · 디자인 `components/templates/` (등록은 `meta.ts`) · 공통 조각 `components/invitation/` |
| 샘플·미리보기 | `/sample/{n}` `/preview` | `app/sample/` · `app/preview/` |
| 이용 후기 | `/reviews` | `app/reviews/page.tsx` |
| 서버 액션 (청첩장·방명록·후기) | - | `app/actions/invitation.ts` · `guestbook.ts` · `review.ts` |
| 후원 | - | `app/actions/donations.ts` · `lib/donations.ts` · `components/DonorWall.tsx` |
| 관리자 | `/admin` | `app/admin/` · `app/actions/admin.ts` · `lib/admin-auth.ts` |
| 사진·음악 올리기 | `/api/uploads/image` `/audio` | `app/api/uploads/` · `lib/upload.ts`·`image.ts` |
| 지난 청첩장 지우기 | `/api/cron/expire-invitations` | `app/api/cron/` (`CRON_SECRET` 필요) |
| 임시 업로드 정리 | - | `instrumentation.ts` (서버 켜질 때 + 6시간마다) · `lib/cleanupTemp.ts` |
| DB | - | `prisma/schema.prisma` · `prisma/migrations/` · `lib/prisma.ts` |
| 약관·개인정보 | `/terms` `/privacy` | `app/terms/` · `app/privacy/` |

## 알아 둘 것
- 새 청첩장 디자인은 `components/templates/` 에 컴포넌트를 만들고 `meta.ts` 에 등록함
- 청첩장 비밀번호는 bcrypt 해시로 저장함

## 규칙
binary 코딩 표준: https://github.com/ljs14741/binaryworld/blob/master/CODING-STANDARD.md

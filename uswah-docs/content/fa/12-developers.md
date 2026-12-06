---
title: برای برنامه‌نویسان
---

## فناوری

TypeScript، pnpm workspaces و Turborepo، بدون Docker: `apps/web` (Next.js)، `apps/api` (Express، Better Auth)، `packages/db` (Drizzle، PostgreSQL با row-level security اجباری).

## قاعده‌ها

- هر جدول مشتری `organization_id`، row-level security اجباری و یک policy دارد؛ پرس‌وجوها هم بر پایهٔ سازمان فیلتر می‌کنند.
- مسیرهای تازهٔ API از `requireRole` استفاده می‌کنند، با Zod اعتبارسنجی می‌کنند و آزمونی میان‌سازمانی دارند.
- migration اعمال‌شده را هرگز ویرایش نکنید؛ تازه اضافه کنید.
- API با حساب محدود وصل می‌شود، نه superuser.

## دستورها

```
pnpm install
pnpm dev:api      # API
pnpm dev          # web
pnpm run check    # lint, typecheck, unit and API tests
pnpm run test:e2e # browser tests
```

## ابزارها

هر ابزار یک ماژول است که `AgentTool` را پیاده می‌کند و یک بار در `app.ts` ثبت می‌شود. اجراها، worker و تأییدها فقط همین رابط را می‌شناسند. ابزار می‌تواند lookup (فقط‌خواندنی، تا ۶ دور) داشته باشد و می‌تواند `edit` نداشته باشد (ابزارهای فقط‌خواندنی).

## نام‌های تنظیمات

سرور این‌ها را می‌خواند: `GEMINI_API_KEY`، `DAILY_RUN_LIMIT`، `EMAIL_USER`، `EMAIL_PASS`، `WEB_ORIGIN`، `APPROVAL_REMIND_DAYS`، `APPROVAL_EXPIRE_DAYS`، `EMBEDDINGS`، `GEMINI_EMBEDDING_MODEL`، `PLATFORM_ADMIN_EMAILS`. مقدارها هرگز در اسناد نوشته نمی‌شوند.

## روزآمد کردن این راهنما

README همین پروژهٔ مستندات را ببینید.

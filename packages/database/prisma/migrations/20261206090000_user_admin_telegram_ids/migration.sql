-- Telegram phụ dùng bot admin bằng cùng 1 tài khoản nhân viên
ALTER TABLE "users" ADD COLUMN "adminTelegramIds" TEXT[] DEFAULT ARRAY[]::TEXT[];

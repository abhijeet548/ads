import { Router } from "express";
import healthRouter from "./health.js";
import authRouter from "./auth.js";
import authSocialRouter from "./auth-social.js";
import userRouter from "./user.js";
import adminRouter from "./admin.js";
import paymentsRouter from "./payments.js";
import skillsRouter from "./skills.js";
import lookerRouter from "./looker.js";
import agenticRouter from "./agentic.js";
import googleOAuthRouter from "./oauth/google.js";
import metaOAuthRouter from "./oauth/meta.js";
import linkedinOAuthRouter from "./oauth/linkedin.js";
import tiktokOAuthRouter from "./oauth/tiktok.js";
import amazonOAuthRouter from "./oauth/amazon.js";
import microsoftOAuthRouter from "./oauth/microsoft.js";
import chatgptOAuthRouter from "./oauth/chatgpt.js";

const router = Router();

router.use(healthRouter);
router.use("/auth", authRouter);
router.use("/auth/social", authSocialRouter);
router.use("/user", userRouter);
router.use("/admin", adminRouter);
router.use("/payments", paymentsRouter);
router.use("/skills", skillsRouter);
router.use("/looker", lookerRouter);
router.use("/agentic", agenticRouter);
router.use("/oauth/google", googleOAuthRouter);
router.use("/oauth/meta", metaOAuthRouter);
router.use("/oauth/linkedin", linkedinOAuthRouter);
router.use("/oauth/tiktok", tiktokOAuthRouter);
router.use("/oauth/amazon", amazonOAuthRouter);
router.use("/oauth/microsoft", microsoftOAuthRouter);
router.use("/oauth/chatgpt", chatgptOAuthRouter);

export default router;

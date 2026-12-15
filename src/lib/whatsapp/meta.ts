/** The dormant Meta connection (receiving messages, Send now) shows only once the server has its app secret and verify token. */
export const metaReady = (env: Record<string, string | undefined> = process.env) => Boolean(env.WHATSAPP_APP_SECRET && env.WHATSAPP_VERIFY_TOKEN);

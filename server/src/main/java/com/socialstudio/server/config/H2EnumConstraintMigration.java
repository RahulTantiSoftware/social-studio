package com.socialstudio.server.config;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * Hibernate 7 creates @Enumerated(STRING) columns in H2 2.x as native H2
 * ENUM('FACEBOOK','INSTAGRAM','YOUTUBE') columns, which ddl-auto=update does
 * NOT alter when new enum values like GOOGLE_DRIVE are added later.
 * Converting PLATFORM to VARCHAR(32) fixes existing H2 databases cleanly.
 */
@Component
public class H2EnumConstraintMigration implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(H2EnumConstraintMigration.class);
    private final JdbcTemplate jdbcTemplate;

    public H2EnumConstraintMigration(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    @Override
    public void run(ApplicationArguments args) {
        try {
            jdbcTemplate.execute("ALTER TABLE SOCIAL_ACCOUNTS ALTER COLUMN PLATFORM VARCHAR(32) NOT NULL");
            log.info("Ensured SOCIAL_ACCOUNTS.PLATFORM is VARCHAR(32) (supports GOOGLE_DRIVE)");
        } catch (Exception e) {
            log.debug("Skipping SOCIAL_ACCOUNTS.PLATFORM migration: {}", e.getMessage());
        }
        try {
            int normalized = jdbcTemplate.update(
                    "UPDATE SOCIAL_ACCOUNTS SET STUDIO_SCOPE = 'MOTION' WHERE STUDIO_SCOPE IS NULL OR STUDIO_SCOPE = ''"
            );
            if (normalized > 0) {
                log.info("Backfilled STUDIO_SCOPE='MOTION' on {} existing social account(s)", normalized);
            }
        } catch (Exception e) {
            log.debug("Skipping SOCIAL_ACCOUNTS.STUDIO_SCOPE backfill: {}", e.getMessage());
        }
        try {
            jdbcTemplate.execute("ALTER TABLE USER_CONVERSATIONS ALTER COLUMN CHAT_TYPE VARCHAR(24)");
            log.info("Ensured USER_CONVERSATIONS.CHAT_TYPE is VARCHAR(24) (supports FLOW_* chats)");
        } catch (Exception e) {
            log.debug("Skipping USER_CONVERSATIONS.CHAT_TYPE migration: {}", e.getMessage());
        }
        try {
            jdbcTemplate.execute("ALTER TABLE CREDIT_TRANSACTIONS ALTER COLUMN TYPE VARCHAR(32) NOT NULL");
            log.info("Ensured CREDIT_TRANSACTIONS.TYPE is VARCHAR(32) (supports FLOW_VIDEO_USAGE)");
        } catch (Exception e) {
            log.debug("Skipping CREDIT_TRANSACTIONS.TYPE migration: {}", e.getMessage());
        }
        try {
            int repaired = jdbcTemplate.update(
                    "UPDATE MEDIA_ASSETS SET SYNC_STATUS = 'READY' WHERE SYNC_STATUS <> 'READY' AND DRIVE_FILE_ID IS NOT NULL AND DRIVE_FILE_ID <> ''"
            );
            if (repaired > 0) {
                log.info("Auto-repaired {} Google Drive video(s) from FAILED/PENDING back to READY", repaired);
            }
        } catch (Exception e) {
            log.debug("Skipping MEDIA_ASSETS status repair: {}", e.getMessage());
        }
        // One-time idempotent repair: move any Google Flow video cards (e.g. /flow_output/ or 16:9 Flow story scenes)
        // that previously leaked into Motion Studio VIDEO / PROMPT_ENGINEER back to the user's FLOW_VIDEO / FLOW_PROMPT chats.
        try {
            var misrouted = jdbcTemplate.queryForList(
                    "SELECT m.ID AS MEDIA_ID, m.USER_ID AS USER_ID, c.ID AS OLD_CONV_ID, c.AGY_CONVERSATION_ID AS OLD_AGY_ID " +
                    "FROM MEDIA_ASSETS m " +
                    "JOIN USER_CONVERSATIONS c ON m.CONVERSATION_ID = c.ID " +
                    "WHERE (c.CHAT_TYPE IS NULL OR c.CHAT_TYPE = 'VIDEO') " +
                    "  AND (LOWER(COALESCE(m.LOCAL_FILE_PATH, '')) LIKE '%/flow_output/%' " +
                    "       OR LOWER(COALESCE(m.LOCAL_FILE_PATH, '')) LIKE '%\\flow_output\\%' " +
                    "       OR LOWER(COALESCE(m.LOCAL_FILE_PATH, '')) LIKE '%chatur_kisan%' " +
                    "       OR (m.ASPECT_RATIO = '16:9' AND LOWER(COALESCE(m.LOCAL_FILE_PATH, '')) LIKE '%scene%'))"
            );
            int movedAssets = 0;
            int movedMsgs = 0;
            for (var row : misrouted) {
                String mediaId = String.valueOf(row.get("MEDIA_ID"));
                String oldConvId = String.valueOf(row.get("OLD_CONV_ID"));
                String oldAgyId = String.valueOf(row.get("OLD_AGY_ID"));
                var flowVidIds = jdbcTemplate.queryForList(
                        "SELECT ID FROM USER_CONVERSATIONS WHERE AGY_CONVERSATION_ID = ?",
                        String.class,
                        "flow-video-" + oldAgyId
                );
                if (flowVidIds.isEmpty()) continue;
                String flowVidConvId = flowVidIds.get(0);
                movedAssets += jdbcTemplate.update(
                        "UPDATE MEDIA_ASSETS SET CONVERSATION_ID = ? WHERE ID = ?",
                        flowVidConvId, mediaId
                );
                movedMsgs += jdbcTemplate.update(
                        "UPDATE CHAT_MESSAGES SET CONVERSATION_ID = ? WHERE MEDIA_ASSET_ID = ? AND CONVERSATION_ID = ?",
                        flowVidConvId, mediaId, oldConvId
                );
                var oldPromptIds = jdbcTemplate.queryForList(
                        "SELECT ID FROM USER_CONVERSATIONS WHERE AGY_CONVERSATION_ID = ?",
                        String.class,
                        "prompt-eng-" + oldAgyId
                );
                var flowPromptIds = jdbcTemplate.queryForList(
                        "SELECT ID FROM USER_CONVERSATIONS WHERE AGY_CONVERSATION_ID = ?",
                        String.class,
                        "flow-prompt-" + oldAgyId
                );
                if (!oldPromptIds.isEmpty() && !flowPromptIds.isEmpty()) {
                    movedMsgs += jdbcTemplate.update(
                            "UPDATE CHAT_MESSAGES SET CONVERSATION_ID = ? WHERE MEDIA_ASSET_ID = ? AND CONVERSATION_ID = ?",
                            flowPromptIds.get(0), mediaId, oldPromptIds.get(0)
                    );
                }
            }
            if (movedAssets > 0 || movedMsgs > 0) {
                log.info("Auto-repaired studio isolation: moved {} Flow MediaAsset(s) and {} chat card(s) from Motion Studio -> Google Flow Studio",
                        movedAssets, movedMsgs);
            }
        } catch (Exception e) {
            log.debug("Skipping Flow media isolation repair: {}", e.getMessage());
        }
        // Viral Scriptwriter Engine v2: upgrade existing ANALYZE & FLOW_ANALYZE chats from medium -> high for stronger scripts
        try {
            int upgradedAnalyzers = jdbcTemplate.update(
                    "UPDATE USER_CONVERSATIONS SET MODEL = 'gemini-4-neon-high' " +
                    "WHERE CHAT_TYPE IN ('ANALYZE', 'FLOW_ANALYZE') " +
                    "  AND (MODEL IS NULL OR MODEL = '' OR LOWER(MODEL) = 'gemini-4-neon-medium')"
            );
            if (upgradedAnalyzers > 0) {
                log.info("Upgraded {} existing ANALYZE/FLOW_ANALYZE conversation(s) to gemini-4-neon-high (Viral Scriptwriter v2)", upgradedAnalyzers);
            }
        } catch (Exception e) {
            log.debug("Skipping ANALYZE model upgrade migration: {}", e.getMessage());
        }
        // Prompt Engineer v3 (Zero-Loss User Intent): upgrade existing PROMPT_ENGINEER & FLOW_PROMPT chats from low -> medium
        try {
            int upgradedRouters = jdbcTemplate.update(
                    "UPDATE USER_CONVERSATIONS SET MODEL = 'gemini-4-neon-medium' " +
                    "WHERE CHAT_TYPE IN ('PROMPT_ENGINEER', 'FLOW_PROMPT') " +
                    "  AND (MODEL IS NULL OR MODEL = '' OR LOWER(MODEL) = 'gemini-4-neon-low')"
            );
            if (upgradedRouters > 0) {
                log.info("Upgraded {} existing PROMPT_ENGINEER/FLOW_PROMPT conversation(s) to gemini-4-neon-medium (Prompt Engineer v3)", upgradedRouters);
            }
        } catch (Exception e) {
            log.debug("Skipping PROMPT_ENGINEER model upgrade migration: {}", e.getMessage());
        }
    }
}

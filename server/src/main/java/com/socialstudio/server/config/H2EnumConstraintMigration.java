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
    }
}

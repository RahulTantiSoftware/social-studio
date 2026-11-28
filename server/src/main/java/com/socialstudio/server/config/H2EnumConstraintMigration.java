package com.socialstudio.server.config;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.util.List;

/**
 * Hibernate ddl-auto=update creates an H2 CHECK constraint for @Enumerated(STRING)
 * columns on initial table creation, but does NOT update that CHECK constraint when
 * new enum values (e.g. GOOGLE_DRIVE) are added later. This migration safely drops
 * any outdated CHECK constraint on SOCIAL_ACCOUNTS so all current/future enum values save cleanly.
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
            List<String> constraints = jdbcTemplate.queryForList(
                    "SELECT CONSTRAINT_NAME FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS "
                            + "WHERE TABLE_NAME = 'SOCIAL_ACCOUNTS' AND CONSTRAINT_TYPE = 'CHECK'",
                    String.class
            );
            for (String name : constraints) {
                if (name != null && name.matches("[A-Za-z0-9_]+")) {
                    jdbcTemplate.execute("ALTER TABLE SOCIAL_ACCOUNTS DROP CONSTRAINT IF EXISTS " + name);
                    log.info("Dropped outdated H2 CHECK constraint {} on SOCIAL_ACCOUNTS", name);
                }
            }
        } catch (Exception e) {
            log.debug("Skipping H2 CHECK constraint migration: {}", e.getMessage());
        }
    }
}

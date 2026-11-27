package com.socialstudio.server.config;

import com.socialstudio.server.media.R2StorageService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;

/**
 * Nightly H2 database backup uploaded to Cloudflare R2 so H2 data is protected off-VM.
 */
@Service
public class H2BackupService {

    private static final Logger log = LoggerFactory.getLogger(H2BackupService.class);

    private final JdbcTemplate jdbcTemplate;
    private final R2StorageService r2StorageService;

    public H2BackupService(JdbcTemplate jdbcTemplate, R2StorageService r2StorageService) {
        this.jdbcTemplate = jdbcTemplate;
        this.r2StorageService = r2StorageService;
    }

    @Scheduled(cron = "0 0 3 * * *")
    public void backupToR2() {
        if (!r2StorageService.isConfigured()) return;
        Path tempZip = null;
        try {
            String date = LocalDate.now().toString();
            tempZip = Files.createTempFile("socialdb-backup-" + date + "-", ".zip");
            Files.deleteIfExists(tempZip);
            String sqlPath = tempZip.toAbsolutePath().toString().replace("\\", "/");
            jdbcTemplate.execute("BACKUP TO '" + sqlPath + "'");

            String key = r2StorageService.buildKey("backups", "h2", "socialdb-" + date + ".zip");
            r2StorageService.getS3Client().putObject(
                    PutObjectRequest.builder()
                            .bucket(r2StorageService.getBucket())
                            .key(key)
                            .contentType("application/zip")
                            .build(),
                    RequestBody.fromFile(tempZip)
            );
            log.info("Nightly H2 backup uploaded to Cloudflare R2: {}", key);
        } catch (Exception e) {
            log.warn("Nightly H2 backup skipped/failed: {}", e.getMessage());
        } finally {
            if (tempZip != null) {
                try { Files.deleteIfExists(tempZip); } catch (Exception ignored) {}
            }
        }
    }
}

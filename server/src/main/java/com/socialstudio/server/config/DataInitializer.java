package com.socialstudio.server.config;

import com.socialstudio.server.api.MediaController;
import com.socialstudio.server.domain.MediaAsset;
import com.socialstudio.server.domain.SocialAccount;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.repository.MediaAssetRepository;
import com.socialstudio.server.repository.UserRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.CommandLineRunner;
import org.springframework.core.io.ClassPathResource;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;

import java.time.Instant;

@Component
public class DataInitializer implements CommandLineRunner {

    private static final Logger log = LoggerFactory.getLogger(DataInitializer.class);
    private static final String DEMO_VIDEO_KEY = MediaController.BUNDLED_PREFIX + "demo/social-studio-demo-reel.mp4";
    private static final String DEMO_THUMB_KEY = MediaController.BUNDLED_PREFIX + "demo/social-studio-demo-thumb.jpg";

    private final UserRepository userRepository;
    private final MediaAssetRepository mediaAssetRepository;
    private final PasswordEncoder passwordEncoder;
    private final String defaultUsername;
    private final String defaultPassword;
    private final boolean metaReviewerEnabled;
    private final String metaReviewerUsername;
    private final String metaReviewerPassword;

    public DataInitializer(
            UserRepository userRepository,
            MediaAssetRepository mediaAssetRepository,
            PasswordEncoder passwordEncoder,
            @Value("${app.admin.default-username:admin}") String defaultUsername,
            @Value("${app.admin.default-password:admin123}") String defaultPassword,
            @Value("${app.meta-reviewer.enabled:true}") boolean metaReviewerEnabled,
            @Value("${app.meta-reviewer.username:metareviewer}") String metaReviewerUsername,
            @Value("${app.meta-reviewer.password:MetaReview@2026}") String metaReviewerPassword
    ) {
        this.userRepository = userRepository;
        this.mediaAssetRepository = mediaAssetRepository;
        this.passwordEncoder = passwordEncoder;
        this.defaultUsername = defaultUsername;
        this.defaultPassword = defaultPassword;
        this.metaReviewerEnabled = metaReviewerEnabled;
        this.metaReviewerUsername = metaReviewerUsername == null ? "" : metaReviewerUsername.trim();
        this.metaReviewerPassword = metaReviewerPassword == null ? "" : metaReviewerPassword.trim();
    }

    @Override
    public void run(String... args) {
        if (userRepository.count() == 0) {
            User admin = new User();
            admin.setUsername(defaultUsername);
            admin.setPasswordHash(passwordEncoder.encode(defaultPassword));
            admin.setRole(User.Role.ADMIN);
            admin.setChannelName("Studio Admin");
            admin.setActive(true);
            userRepository.save(admin);
            log.info("Seeded default admin user: {}", defaultUsername);
        }

        if (metaReviewerEnabled && !metaReviewerUsername.isBlank() && !metaReviewerPassword.isBlank()) {
            seedMetaReviewerAccount();
        }

        lockBrainoraMotionToImageOnly();
    }

    private void lockBrainoraMotionToImageOnly() {
        userRepository.findByUsernameIgnoreCase("sandeep").ifPresent(sandeep -> {
            if (sandeep.getMotionFlowEnabledRaw() == null
                    || (sandeep.isMotionFlowEnabled()
                        && "OMNI_1_2_FLASH".equalsIgnoreCase(sandeep.getMotionFlowModel())
                        && "TEXT_TO_VIDEO".equalsIgnoreCase(sandeep.getMotionFlowGenerationMode()))) {
                sandeep.setMotionFlowEnabled(false);
                userRepository.save(sandeep);
                log.info("Locked @{} Motion Chat to FREE Google Flow Image-Only mode (Nano Banana 3, zero paid Flow video clips)", sandeep.getUsername());
            }
        });
    }

    private void seedMetaReviewerAccount() {
        User reviewer = userRepository.findByUsername(metaReviewerUsername).orElse(null);
        if (reviewer == null) {
            reviewer = new User();
            reviewer.setUsername(metaReviewerUsername);
            reviewer.setPasswordHash(passwordEncoder.encode(metaReviewerPassword));
            reviewer.setRole(User.Role.OPERATOR);
            reviewer.setChannelName("Meta App Review Demo");
            reviewer.setActive(true);
            reviewer.setSubscriptionStatus("ACTIVE");
            reviewer.setSubscriptionPlan("PRO");
            reviewer.setOnboardingCompleted(true);
            reviewer.setStudioTrainingStatus("READY");
            reviewer.setCreditBalance(5000L);
            reviewer.setTotalCreditsPurchased(5000L);
            reviewer = userRepository.save(reviewer);
            log.info("Seeded Meta App Review test account: @{}", metaReviewerUsername);
        } else if (!reviewer.isActive()) {
            reviewer.setActive(true);
            reviewer.setOnboardingCompleted(true);
            reviewer.setStudioTrainingStatus("READY");
            reviewer = userRepository.save(reviewer);
        }

        boolean hasDemo = mediaAssetRepository.findByUserIdOrderByCreatedAtDesc(reviewer.getId()).stream()
                .anyMatch(m -> m.getSyncStatus() == MediaAsset.SyncStatus.READY);
        if (!hasDemo) {
            ClassPathResource demoMp4 = new ClassPathResource("demo/social-studio-demo-reel.mp4");
            if (demoMp4.exists()) {
                long fileSize = 96755L;
                try {
                    fileSize = demoMp4.contentLength();
                } catch (Exception ignored) {}
                MediaAsset demo = new MediaAsset();
                demo.setUser(reviewer);
                demo.setStudioScope(SocialAccount.SCOPE_MOTION);
                demo.setLocalFilePath("Social_Studio_Demo_Reel_9x16.mp4");
                demo.setDisplayTitle("Social Studio Demo Reel");
                demo.setStorageProvider("STUDIO_DEMO");
                demo.setR2VideoKey(DEMO_VIDEO_KEY);
                demo.setR2ThumbKey(DEMO_THUMB_KEY);
                demo.setDurationSec(6);
                demo.setFileSizeBytes(fileSize);
                demo.setFps(30.0);
                demo.setVideoCodec("h264");
                demo.setAudioCodec("aac");
                demo.setResolution("1080x1920");
                demo.setAspectRatio("9:16");
                demo.setSyncStatus(MediaAsset.SyncStatus.READY);
                demo.setCreatedAt(Instant.now());
                demo.setUpdatedAt(Instant.now());
                mediaAssetRepository.save(demo);
                log.info("Seeded ready 9:16 demo reel for Meta reviewer @{}", metaReviewerUsername);
            }
        }
    }
}

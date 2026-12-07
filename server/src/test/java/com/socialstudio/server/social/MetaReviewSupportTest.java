package com.socialstudio.server.social;

import com.socialstudio.server.api.MediaController;
import com.socialstudio.server.api.SocialAccountController;
import com.socialstudio.server.config.DataInitializer;
import com.socialstudio.server.domain.MediaAsset;
import com.socialstudio.server.domain.PublishJob;
import com.socialstudio.server.domain.SocialAccount;
import com.socialstudio.server.domain.User;
import com.socialstudio.server.repository.MediaAssetRepository;
import com.socialstudio.server.repository.PublishJobRepository;
import com.socialstudio.server.repository.SocialAccountRepository;
import com.socialstudio.server.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.io.ClassPathResource;
import org.springframework.test.context.ActiveProfiles;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
@ActiveProfiles("test")
class MetaReviewSupportTest {

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private MediaAssetRepository mediaAssetRepository;

    @Autowired
    private DataInitializer dataInitializer;

    @Autowired
    private SocialAccountRepository socialAccountRepository;

    @Autowired
    private PublishJobRepository publishJobRepository;

    @Autowired
    private SocialAccountController socialAccountController;

    @Test
    void bundledKeySecurityValidationRejectsTraversal() {
        assertTrue(MediaController.isBundledKey("bundled:demo/social-studio-demo-reel.mp4"));
        assertTrue(MediaController.isBundledKey("bundled:demo/social-studio-demo-thumb.jpg"));
        assertEquals("demo/social-studio-demo-reel.mp4",
                MediaController.extractBundledPath("bundled:demo/social-studio-demo-reel.mp4"));

        assertFalse(MediaController.isBundledKey("bundled:demo/../application.yml"));
        assertFalse(MediaController.isBundledKey("bundled:application-local.yml"));
        assertFalse(MediaController.isBundledKey("gdrive:abc123"));
        assertFalse(MediaController.isBundledKey(null));
    }

    @Test
    void bundledDemoReelAndThumbExistOnClasspath() throws Exception {
        ClassPathResource mp4 = new ClassPathResource("demo/social-studio-demo-reel.mp4");
        ClassPathResource jpg = new ClassPathResource("demo/social-studio-demo-thumb.jpg");
        assertTrue(mp4.exists(), "Demo reel MP4 must exist on classpath");
        assertTrue(jpg.exists(), "Demo thumbnail JPG must exist on classpath");
        assertTrue(mp4.contentLength() > 10_000, "Demo reel MP4 must be non-trivial");
        assertTrue(jpg.contentLength() > 2_000, "Demo thumbnail JPG must be non-trivial");
    }

    @Test
    void dataInitializerSeedsMetaReviewerAndDemoVideoIdempotently() {
        User reviewer = userRepository.findByUsername("metareviewer").orElse(null);
        assertNotNull(reviewer, "metareviewer user should be seeded");
        assertEquals(User.Role.OPERATOR, reviewer.getRole(), "metareviewer must be OPERATOR (non-ADMIN)");
        assertTrue(reviewer.isActive());
        assertEquals("ACTIVE", reviewer.getSubscriptionStatus());
        assertTrue(reviewer.isOnboardingCompleted());
        assertEquals("READY", reviewer.getStudioTrainingStatus());
        assertTrue(reviewer.getCreditBalance() >= 5000L);

        List<MediaAsset> assetsBefore = mediaAssetRepository.findByUserIdOrderByCreatedAtDesc(reviewer.getId());
        assertEquals(1, assetsBefore.size(), "metareviewer should have 1 ready demo video");
        MediaAsset demo = assetsBefore.get(0);
        assertEquals(MediaAsset.SyncStatus.READY, demo.getSyncStatus());
        assertEquals("9:16", demo.getAspectRatio());
        assertEquals("1080x1920", demo.getResolution());
        assertTrue(MediaController.isBundledKey(demo.getR2VideoKey()));

        // Re-running DataInitializer must be idempotent (no duplicate demo videos)
        dataInitializer.run();
        List<MediaAsset> assetsAfter = mediaAssetRepository.findByUserIdOrderByCreatedAtDesc(reviewer.getId());
        assertEquals(1, assetsAfter.size(), "DataInitializer must not duplicate demo video");
    }

    @Test
    void disconnectingSocialAccountWithPublishJobsSucceedsCleanly() {
        User reviewer = userRepository.findByUsername("metareviewer").orElseThrow();
        MediaAsset demo = mediaAssetRepository.findByUserIdOrderByCreatedAtDesc(reviewer.getId()).get(0);

        SocialAccount fb = new SocialAccount();
        fb.setUser(reviewer);
        fb.setPlatform(SocialAccount.Platform.FACEBOOK);
        fb.setStudioScope(SocialAccount.SCOPE_MOTION);
        fb.setPlatformAccountId("test-page-123");
        fb.setAccountName("Test Disconnect Page");
        fb.setAccessTokenEnc("enc-dummy");
        fb.setStatus(SocialAccount.Status.CONNECTED);
        fb = socialAccountRepository.save(fb);

        PublishJob job = new PublishJob();
        job.setMediaAsset(demo);
        job.setSocialAccount(fb);
        job.setTitle("Test Demo");
        job.setCaption("Test Caption");
        job.setVisibility(PublishJob.Visibility.PUBLIC);
        job.setStatus(PublishJob.Status.PUBLISHED);
        publishJobRepository.save(job);

        final String accId = fb.getId();
        assertDoesNotThrow(() -> socialAccountController.disconnect(reviewer, accId));
        assertTrue(socialAccountRepository.findById(accId).isEmpty());
    }
}

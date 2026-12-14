package com.socialstudio.server.social;

import com.socialstudio.server.domain.MediaAsset;
import com.socialstudio.server.domain.SocialAccount;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

import java.io.ByteArrayOutputStream;
import java.net.InetSocketAddress;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.List;
import java.util.Random;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

class SocialPublishLongVideoTest {

    private static final Pattern CONTENT_RANGE_PATTERN = Pattern.compile("bytes (\\d+)-(\\d+)/(\\d+)");

    @Test
    void detectsLongForm16x9VsShortForm9x16Accurately() {
        // 1. 12-minute 16:9 Google Flow story -> LONG VIDEO (NOT Short)
        MediaAsset brainoraMovie = new MediaAsset();
        brainoraMovie.setStudioScope(SocialAccount.SCOPE_FLOW);
        brainoraMovie.setAspectRatio("16:9");
        brainoraMovie.setResolution("1920x1080");
        brainoraMovie.setDurationSec(725);
        brainoraMovie.setLocalFilePath("/workspace/Brainora/google_flow/2026-12_chatur_kisan/final/Brainora_Chatur_Kisan_Complete_15Scenes_Clean_16x9.mp4");
        assertThat(SocialPublishService.isLongFormVideo(brainoraMovie)).isTrue();
        assertThat(SocialPublishService.isShortFormVideo(brainoraMovie)).isFalse();

        // 2. Even a 48s 16:9 Flow preview is widescreen -> LONG VIDEO (NEVER YouTube Shorts)
        MediaAsset flowPreview = new MediaAsset();
        flowPreview.setStudioScope(SocialAccount.SCOPE_FLOW);
        flowPreview.setAspectRatio("16:9");
        flowPreview.setResolution("1920x1080");
        flowPreview.setDurationSec(48);
        assertThat(SocialPublishService.isLongFormVideo(flowPreview)).isTrue();
        assertThat(SocialPublishService.isShortFormVideo(flowPreview)).isFalse();

        // 3. Filename _16x9 fallback even if aspectRatio is null -> LONG VIDEO
        MediaAsset filenameOnly = new MediaAsset();
        filenameOnly.setLocalFilePath("Story_Episode_1_16x9.mp4");
        filenameOnly.setDurationSec(55);
        assertThat(SocialPublishService.isLongFormVideo(filenameOnly)).isTrue();
        assertThat(SocialPublishService.isShortFormVideo(filenameOnly)).isFalse();

        // 4. 9:16 vertical 45s Motion Studio Reel -> SHORT
        MediaAsset motionShort = new MediaAsset();
        motionShort.setStudioScope(SocialAccount.SCOPE_MOTION);
        motionShort.setAspectRatio("9:16");
        motionShort.setResolution("1080x1920");
        motionShort.setDurationSec(45);
        motionShort.setLocalFilePath("RivaanshPrep_20_Real_Numbers_9x16.mp4");
        assertThat(SocialPublishService.isLongFormVideo(motionShort)).isFalse();
        assertThat(SocialPublishService.isShortFormVideo(motionShort)).isTrue();
    }

    @Test
    void stripsShortsHashtagsAndTagsForLongVideosWhilePreservingForShorts() {
        String longTitle = SocialPublishService.stripShortsHashtags("चतुर किसान और जादुई आम #shorts #YouTubeShorts");
        assertThat(longTitle).isEqualTo("चतुर किसान और जादुई आम");

        String longDesc = SocialPublishService.stripShortsHashtags(
                "कहानी शुरू होती है...\n\n00:00 परिचय\n01:20 जादुई पेड़\n\n#hindistories #shorts #moralstory #ytshorts #panchatantra"
        );
        assertThat(longDesc).doesNotContainIgnoringCase("#shorts");
        assertThat(longDesc).doesNotContainIgnoringCase("#ytshorts");
        assertThat(longDesc).contains("00:00 परिचय");
        assertThat(longDesc).contains("#hindistories");
        assertThat(longDesc).contains("#moralstory");

        List<String> longTags = SocialPublishService.buildYouTubeTags(
                "shorts, hindi kahani, YouTubeShorts, moral story, short",
                "Watch now #hindistories #shorts #animation",
                false
        );
        assertThat(longTags).doesNotContain("shorts", "short", "YouTubeShorts", "youtubeshorts");
        assertThat(longTags).contains("hindi kahani", "moral story", "hindistories", "animation");

        List<String> shortTags = SocialPublishService.buildYouTubeTags(
                "maths tricks, cbse class 10",
                "Quick trick #shorts",
                true
        );
        assertThat(shortTags).contains("shorts", "maths tricks", "cbse class 10");
    }

    @Test
    void enforcesYouTube2025PolicySanitizersForTitlesDescriptionsHashtagsAndCoppa() {
        // 1. Long-form title strips #shorts, stray '#', <>, and broken trailing commas
        String cleanLongTitle = SocialPublishService.sanitizeYouTubeTitle(
                "UP Police SI 2026: Age Limit # #shorts | <Draft>, ",
                false
        );
        assertThat(cleanLongTitle).isEqualTo("UP Police SI 2026: Age Limit | Draft");
        assertThat(cleanLongTitle).doesNotContainIgnoringCase("#shorts");
        assertThat(cleanLongTitle).doesNotEndWith(",");

        // 2. Short title strips broken trailing comma while keeping #shorts cleanly
        String cleanShortTitle = SocialPublishService.sanitizeYouTubeTitle(
                "Top 10 Govt Jobs | IAS, IPS, IFS, RBI, ISRO,",
                true
        );
        assertThat(cleanShortTitle).isEqualTo("Top 10 Govt Jobs | IAS, IPS, IFS, RBI, ISRO");

        // 3. Long-form description strips copy-pasted Shorts 'Related Video' line, #shorts, #kids, and caps hashtags at 6
        String dirtyLongDesc = """
                पूरा 10 मिनट का ऑफिशियल गाइड नीचे Related Video में देखें!
                UP Police SI 2026 पूरा फिजिकल गाइड।

                00:00 परिचय
                01:30 हाइट और दौड़ नियम

                #UPPolice #UPSI #GovtJobs #SarkariNaukri #Shorts #KidsCartoon #PoliceBharti #BrainoraCareers #Tag7 #Tag8 #Tag9
                Disclaimer: Brainora Careers (@Brainorasp) is an independent educational channel.
                """;
        String cleanLongDesc = SocialPublishService.sanitizeYouTubeDescription(dirtyLongDesc, false, false);
        assertThat(cleanLongDesc).doesNotContainIgnoringCase("Related Video");
        assertThat(cleanLongDesc).doesNotContainIgnoringCase("#shorts");
        assertThat(cleanLongDesc).doesNotContainIgnoringCase("#kidscartoon");
        assertThat(cleanLongDesc).contains("00:00 परिचय");
        assertThat(cleanLongDesc).contains("Disclaimer: Brainora Careers (@Brainorasp)");
        Matcher hm = Pattern.compile("#[\\p{L}\\p{N}_]{2,40}").matcher(cleanLongDesc);
        int hashtagCount = 0;
        while (hm.find()) hashtagCount++;
        assertThat(hashtagCount).isLessThanOrEqualTo(6);

        // 4. COPPA tags filter removes kids-only tags when madeForKids=false
        List<String> safeTags = SocialPublishService.buildYouTubeTags(
                "govt jobs, kids cartoon, nursery rhymes, sarkari naukri, bachchon ki kahani",
                "Watch now #govtjobs #kidscartoon #BrainoraCareers",
                true,
                false
        );
        assertThat(safeTags).contains("shorts", "govt jobs", "sarkari naukri", "BrainoraCareers");
        assertThat(safeTags).doesNotContain("kids cartoon", "nursery rhymes", "bachchon ki kahani", "kidscartoon");
    }

    @Test
    void chunkedYouTubeResumableUploadRecoversFrom503WithExactByteIntegrity() throws Exception {
        // 700 KiB random payload -> 3 chunks of 256 KiB (256 + 256 + 188 KiB)
        byte[] payload = new byte[700 * 1024];
        new Random(42L).nextBytes(payload);
        Path tempFile = Files.createTempFile("yt-chunked-test-", ".mp4");
        Files.write(tempFile, payload);

        ByteArrayOutputStream serverBuffer = new ByteArrayOutputStream(payload.length);
        AtomicBoolean injected503 = new AtomicBoolean(false);
        AtomicInteger probeCount = new AtomicInteger(0);
        AtomicInteger chunkPutCount = new AtomicInteger(0);

        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/upload", exchange -> {
            String contentRange = exchange.getRequestHeaders().getFirst("Content-Range");
            byte[] reqBytes = exchange.getRequestBody().readAllBytes();

            // Offset probe: bytes */total
            if (contentRange != null && contentRange.startsWith("bytes */")) {
                probeCount.incrementAndGet();
                int received = serverBuffer.size();
                if (received > 0) {
                    exchange.getResponseHeaders().add("Range", "bytes=0-" + (received - 1));
                }
                exchange.sendResponseHeaders(308, -1);
                exchange.close();
                return;
            }

            chunkPutCount.incrementAndGet();
            Matcher m = CONTENT_RANGE_PATTERN.matcher(contentRange != null ? contentRange : "");
            assertThat(m.matches()).isTrue();
            long start = Long.parseLong(m.group(1));
            long end = Long.parseLong(m.group(2));
            long total = Long.parseLong(m.group(3));

            assertThat(total).isEqualTo(payload.length);
            assertThat(reqBytes.length).isEqualTo((int) (end - start + 1));

            // Inject transient 503 once on Chunk 2 to prove offset probe + recovery works!
            if (start == 256 * 1024 && injected503.compareAndSet(false, true)) {
                byte[] err = "{\"error\":\"backend transient\"}".getBytes();
                exchange.sendResponseHeaders(503, err.length);
                exchange.getResponseBody().write(err);
                exchange.close();
                return;
            }

            assertThat(start).isEqualTo(serverBuffer.size());
            serverBuffer.write(reqBytes);

            if (serverBuffer.size() < payload.length) {
                exchange.getResponseHeaders().add("Range", "bytes=0-" + (serverBuffer.size() - 1));
                exchange.sendResponseHeaders(308, -1);
                exchange.close();
            } else {
                byte[] ok = "{\"id\":\"yt_long_16x9_ok\"}".getBytes();
                exchange.getResponseHeaders().add("Content-Type", "application/json");
                exchange.sendResponseHeaders(200, ok.length);
                exchange.getResponseBody().write(ok);
                exchange.close();
            }
        });
        server.start();

        try {
            SocialPublishService service = new SocialPublishService(
                    null, null, null, null, null, null, null, new ObjectMapper()
            );
            String url = "http://127.0.0.1:" + server.getAddress().getPort() + "/upload";
            String responseJson = service.uploadFileChunkedResumable(url, tempFile, payload.length, 256 * 1024);

            assertThat(responseJson).contains("\"yt_long_16x9_ok\"");
            assertThat(injected503.get()).isTrue();
            assertThat(probeCount.get()).isGreaterThanOrEqualTo(1);
            assertThat(chunkPutCount.get()).isEqualTo(4); // Chunk1 + Chunk2(503) + Chunk2(retry) + Chunk3

            byte[] expectedSha = MessageDigest.getInstance("SHA-256").digest(payload);
            byte[] actualSha = MessageDigest.getInstance("SHA-256").digest(serverBuffer.toByteArray());
            assertThat(actualSha).isEqualTo(expectedSha);
        } finally {
            server.stop(0);
            Files.deleteIfExists(tempFile);
        }
    }

    @Test
    void detectsJpegAndPngThumbnailMagicBytesAndRejectsOversizedThumbnails() {
        byte[] jpegHeader = new byte[]{(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, (byte) 0xE0, 0x00};
        byte[] pngHeader = new byte[]{(byte) 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A};

        assertThat(SocialPublishService.detectImageContentType(jpegHeader, null)).isEqualTo("image/jpeg");
        assertThat(SocialPublishService.detectImageContentType(pngHeader, "image/jpeg")).isEqualTo("image/png");

        SocialAccount yt = new SocialAccount();
        yt.setPlatform(SocialAccount.Platform.YOUTUBE);
        yt.setAccountName("Brainora");
        SocialPublishService service = new SocialPublishService(
                null, null, null, null, null, null, null, new ObjectMapper()
        );

        byte[] tooBig = new byte[(2 * 1024 * 1024) + 10];
        org.assertj.core.api.Assertions.assertThatThrownBy(() ->
                service.uploadCustomYouTubeThumbnail(yt, "dQw4w9WgXcQ", null, tooBig, "image/jpeg")
        ).isInstanceOf(IllegalArgumentException.class).hasMessageContaining("2 MB");

        org.assertj.core.api.Assertions.assertThatThrownBy(() ->
                service.uploadCustomYouTubeThumbnail(yt, "bad id!", null, jpegHeader, "image/jpeg")
        ).isInstanceOf(IllegalArgumentException.class).hasMessageContaining("Invalid YouTube video ID");
    }
}

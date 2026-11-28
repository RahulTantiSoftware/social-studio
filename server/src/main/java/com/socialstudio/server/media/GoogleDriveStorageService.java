package com.socialstudio.server.media;

import com.socialstudio.server.domain.SocialAccount;
import com.socialstudio.server.repository.SocialAccountRepository;
import com.socialstudio.server.social.SocialOAuthService;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.io.InputStream;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;

@Service
public class GoogleDriveStorageService {

    public static final String GDRIVE_PREFIX = "gdrive:";
    private static final Logger log = LoggerFactory.getLogger(GoogleDriveStorageService.class);

    private final SocialAccountRepository socialAccountRepository;
    private final SocialOAuthService oauthService;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;
    private final Map<String, String> folderCache = new ConcurrentHashMap<>();

    public GoogleDriveStorageService(
            SocialAccountRepository socialAccountRepository,
            SocialOAuthService oauthService,
            ObjectMapper objectMapper
    ) {
        this.socialAccountRepository = socialAccountRepository;
        this.oauthService = oauthService;
        this.objectMapper = objectMapper;
        this.httpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(20)).build();
    }

    public static boolean isDriveKey(String key) {
        return key != null && key.startsWith(GDRIVE_PREFIX) && key.length() > GDRIVE_PREFIX.length();
    }

    public static String extractFileId(String key) {
        return isDriveKey(key) ? key.substring(GDRIVE_PREFIX.length()) : null;
    }

    public static String viewUrl(String fileId) {
        return fileId == null || fileId.isBlank()
                ? null
                : "https://drive.google.com/file/d/" + fileId + "/view";
    }

    public Optional<SocialAccount> findDriveAccount(String userId) {
        return socialAccountRepository.findByUserId(userId).stream()
                .filter(a -> a.getPlatform() == SocialAccount.Platform.GOOGLE_DRIVE
                        && a.getStatus() == SocialAccount.Status.CONNECTED)
                .findFirst();
    }

    public String ensureStudioFolder(SocialAccount driveAcc, String accessToken) throws Exception {
        String cached = folderCache.get(driveAcc.getId());
        if (cached != null) return cached;

        String q = "name='Social Studio' and mimeType='application/vnd.google-apps.folder' and trashed=false";
        String searchUrl = "https://www.googleapis.com/drive/v3/files?q="
                + URLEncoder.encode(q, StandardCharsets.UTF_8)
                + "&fields=files(id,name)&pageSize=5";
        HttpRequest searchReq = HttpRequest.newBuilder(URI.create(searchUrl))
                .header("Authorization", "Bearer " + accessToken)
                .GET()
                .build();
        HttpResponse<String> searchRes = httpClient.send(searchReq, HttpResponse.BodyHandlers.ofString());
        if (searchRes.statusCode() < 300) {
            JsonNode files = objectMapper.readTree(searchRes.body()).path("files");
            if (files.isArray() && !files.isEmpty()) {
                String id = files.get(0).path("id").asString("");
                if (!id.isBlank()) {
                    folderCache.put(driveAcc.getId(), id);
                    return id;
                }
            }
        }

        String metaJson = objectMapper.writeValueAsString(Map.of(
                "name", "Social Studio",
                "mimeType", "application/vnd.google-apps.folder"
        ));
        HttpRequest createReq = HttpRequest.newBuilder(URI.create("https://www.googleapis.com/drive/v3/files?fields=id"))
                .header("Authorization", "Bearer " + accessToken)
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(metaJson))
                .build();
        HttpResponse<String> createRes = httpClient.send(createReq, HttpResponse.BodyHandlers.ofString());
        if (createRes.statusCode() >= 300) {
            throw new IllegalStateException("Failed to create Social Studio folder in Drive (" + createRes.statusCode() + ")");
        }
        String folderId = objectMapper.readTree(createRes.body()).path("id").asString("");
        if (!folderId.isBlank()) {
            folderCache.put(driveAcc.getId(), folderId);
        }
        return folderId;
    }

    /**
     * Initiates a Google Drive Resumable Upload session so pc-connector can PUT
     * the video/thumbnail directly to the user's Google Drive without sending
     * OAuth tokens to the PC or buffering large files on the GCP VM.
     */
    public String initiateResumableUpload(SocialAccount driveAcc, String fileName, String mimeType) throws Exception {
        String accessToken = oauthService.getValidAccessToken(driveAcc);
        String folderId = ensureStudioFolder(driveAcc, accessToken);

        Map<String, Object> metadata = folderId != null && !folderId.isBlank()
                ? Map.of("name", fileName, "parents", List.of(folderId))
                : Map.of("name", fileName);
        String metaJson = objectMapper.writeValueAsString(metadata);

        HttpRequest initReq = HttpRequest.newBuilder(
                        URI.create("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id"))
                .header("Authorization", "Bearer " + accessToken)
                .header("Content-Type", "application/json; charset=UTF-8")
                .header("X-Upload-Content-Type", mimeType)
                .POST(HttpRequest.BodyPublishers.ofString(metaJson))
                .build();

        HttpResponse<String> res = httpClient.send(initReq, HttpResponse.BodyHandlers.ofString());
        if (res.statusCode() >= 300) {
            throw new IllegalStateException("Google Drive resumable init failed (" + res.statusCode() + "): " + res.body());
        }
        return res.headers().firstValue("location")
                .orElseThrow(() -> new IllegalStateException("Google Drive did not return resumable upload Location"));
    }

    public byte[] downloadBytes(SocialAccount driveAcc, String fileId) throws Exception {
        String accessToken = oauthService.getValidAccessToken(driveAcc);
        HttpRequest req = HttpRequest.newBuilder(
                        URI.create("https://www.googleapis.com/drive/v3/files/" + fileId + "?alt=media"))
                .header("Authorization", "Bearer " + accessToken)
                .GET()
                .build();
        HttpResponse<byte[]> res = httpClient.send(req, HttpResponse.BodyHandlers.ofByteArray());
        if (res.statusCode() >= 300) {
            throw new IllegalStateException("Google Drive download failed (" + res.statusCode() + ")");
        }
        return res.body();
    }

    public void streamToResponse(
            SocialAccount driveAcc,
            String fileId,
            String rangeHeader,
            String defaultContentType,
            HttpServletResponse response
    ) throws Exception {
        String accessToken = oauthService.getValidAccessToken(driveAcc);
        var builder = HttpRequest.newBuilder(
                        URI.create("https://www.googleapis.com/drive/v3/files/" + fileId + "?alt=media"))
                .header("Authorization", "Bearer " + accessToken)
                .GET();
        if (rangeHeader != null && !rangeHeader.isBlank()) {
            builder.header("Range", rangeHeader);
        }

        HttpResponse<InputStream> res = httpClient.send(builder.build(), HttpResponse.BodyHandlers.ofInputStream());
        response.setStatus(res.statusCode());
        response.setHeader("Accept-Ranges", "bytes");
        response.setHeader("Cache-Control", "private, max-age=3600");
        response.setContentType(res.headers().firstValue("content-type").orElse(defaultContentType));
        res.headers().firstValue("content-range").ifPresent(v -> response.setHeader("Content-Range", v));
        res.headers().firstValue("content-length").ifPresent(v -> response.setHeader("Content-Length", v));

        try (InputStream in = res.body(); var out = response.getOutputStream()) {
            in.transferTo(out);
            out.flush();
        } catch (Exception e) {
            log.debug("Client closed Drive stream early for {}: {}", fileId, e.getMessage());
        }
    }
}

package com.socialstudio.server.media;

import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.S3Configuration;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.model.HeadBucketRequest;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;
import software.amazon.awssdk.services.s3.presigner.model.GetObjectPresignRequest;
import software.amazon.awssdk.services.s3.presigner.model.PutObjectPresignRequest;

import java.net.URI;
import java.time.Duration;

@Service
public class R2StorageService {

    private static final Logger log = LoggerFactory.getLogger(R2StorageService.class);

    private final String endpoint;
    private final String bucket;
    private final String publicUrl;
    private final String keyPrefix;
    private final S3Client s3Client;
    private final S3Presigner presigner;
    private final boolean configured;

    public R2StorageService(
            @Value("${app.r2.endpoint:}") String endpoint,
            @Value("${app.r2.bucket:}") String bucket,
            @Value("${app.r2.access-key-id:}") String accessKeyId,
            @Value("${app.r2.secret-access-key:}") String secretAccessKey,
            @Value("${app.r2.public-url:}") String publicUrl,
            @Value("${app.r2.key-prefix:social-studio}") String keyPrefix
    ) {
        this.endpoint = endpoint == null ? "" : endpoint.trim();
        this.bucket = bucket == null ? "" : bucket.trim();
        this.publicUrl = publicUrl == null ? "" : publicUrl.trim().replaceAll("/+$", "");
        this.keyPrefix = keyPrefix == null || keyPrefix.isBlank() ? "social-studio" : keyPrefix.trim();

        boolean hasCreds = !this.endpoint.isEmpty()
                && !this.bucket.isEmpty()
                && accessKeyId != null && !accessKeyId.isBlank()
                && secretAccessKey != null && !secretAccessKey.isBlank();

        if (hasCreds) {
            var creds = StaticCredentialsProvider.create(
                    AwsBasicCredentials.create(accessKeyId.trim(), secretAccessKey.trim())
            );
            var s3Config = S3Configuration.builder()
                    .pathStyleAccessEnabled(true)
                    .chunkedEncodingEnabled(false)
                    .build();

            this.s3Client = S3Client.builder()
                    .endpointOverride(URI.create(this.endpoint))
                    .region(Region.of("auto"))
                    .credentialsProvider(creds)
                    .serviceConfiguration(s3Config)
                    .build();

            this.presigner = S3Presigner.builder()
                    .endpointOverride(URI.create(this.endpoint))
                    .region(Region.of("auto"))
                    .credentialsProvider(creds)
                    .serviceConfiguration(s3Config)
                    .build();

            this.configured = true;
            log.info("Cloudflare R2 configured (bucket={}, prefix={})", this.bucket, this.keyPrefix);
        } else {
            this.s3Client = null;
            this.presigner = null;
            this.configured = false;
            log.warn("Cloudflare R2 credentials not set — running in unconfigured/mock mode");
        }
    }

    public boolean isConfigured() {
        return configured;
    }

    public String getBucket() {
        return bucket;
    }

    public String buildKey(String folder, String userId, String filename) {
        return keyPrefix + "/" + folder + "/" + userId + "/" + filename;
    }

    public void putBytes(String key, byte[] data, String contentType) {
        if (!configured || s3Client == null) {
            return;
        }
        PutObjectRequest putReq = PutObjectRequest.builder()
                .bucket(bucket)
                .key(key)
                .contentType(contentType != null && !contentType.isBlank() ? contentType : "application/octet-stream")
                .build();
        s3Client.putObject(putReq, RequestBody.fromBytes(data));
    }

    public String presignPutUrl(String key, String contentType, Duration ttl) {
        if (!configured) {
            return "https://r2-not-configured.local/put/" + key;
        }
        PutObjectRequest putReq = PutObjectRequest.builder()
                .bucket(bucket)
                .key(key)
                .contentType(contentType)
                .build();
        PutObjectPresignRequest presignReq = PutObjectPresignRequest.builder()
                .signatureDuration(ttl)
                .putObjectRequest(putReq)
                .build();
        return presigner.presignPutObject(presignReq).url().toString();
    }

    public String presignGetUrl(String key, Duration ttl) {
        if (key == null || key.isBlank()) return null;
        if (!publicUrl.isEmpty()) {
            return publicUrl + "/" + key;
        }
        if (!configured) {
            return null;
        }
        GetObjectRequest getReq = GetObjectRequest.builder()
                .bucket(bucket)
                .key(key)
                .build();
        GetObjectPresignRequest presignReq = GetObjectPresignRequest.builder()
                .signatureDuration(ttl)
                .getObjectRequest(getReq)
                .build();
        return presigner.presignGetObject(presignReq).url().toString();
    }

    public boolean checkBucketConnectivity() {
        if (!configured) return false;
        s3Client.headBucket(HeadBucketRequest.builder().bucket(bucket).build());
        return true;
    }

    public S3Client getS3Client() {
        return s3Client;
    }

    @PreDestroy
    public void shutdown() {
        if (presigner != null) presigner.close();
        if (s3Client != null) s3Client.close();
    }
}

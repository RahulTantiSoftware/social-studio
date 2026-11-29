package com.socialstudio.server.api;

import com.socialstudio.server.connector.ConnectorHubService;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import java.util.Map;

@RestController
@RequestMapping("/api/chat")
public class VoiceController {

    private static final long MAX_AUDIO_BYTES = 2_500_000L; // ~2.5 MB (~3 mins compressed voice)

    private final ConnectorHubService connectorHubService;

    public VoiceController(ConnectorHubService connectorHubService) {
        this.connectorHubService = connectorHubService;
    }

    @PostMapping(value = "/transcribe", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<?> transcribe(
            @RequestParam("audio") MultipartFile audio,
            @RequestParam(value = "language", required = false, defaultValue = "auto") String language
    ) {
        try {
            if (audio == null || audio.isEmpty()) {
                return ResponseEntity.badRequest().body(Map.of("error", "Audio recording is empty"));
            }
            if (audio.getSize() > MAX_AUDIO_BYTES) {
                return ResponseEntity.badRequest().body(Map.of("error", "Voice note too long (max ~2.5 MB / 3 minutes)"));
            }

            ConnectorHubService.TranscriptionResult result = connectorHubService.requestTranscription(
                    audio.getBytes(),
                    audio.getContentType(),
                    language
            );
            if (result.error() != null && !result.error().isBlank()) {
                return ResponseEntity.status(503).body(Map.of("error", result.error()));
            }
            return ResponseEntity.ok(Map.of(
                    "text", result.text() != null ? result.text().trim() : "",
                    "language", result.language() != null ? result.language() : ""
            ));
        } catch (Exception e) {
            return ResponseEntity.status(500).body(Map.of("error", "Transcription failed: " + e.getMessage()));
        }
    }
}

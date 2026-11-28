package com.socialstudio.server.config;

import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

/**
 * Serves Next.js static export routes cleanly from classpath:/static/ when
 * deployed as a single self-contained JAR.
 */
@Controller
public class SpaForwardController {

    @GetMapping("/login")
    public String loginPage() {
        return "forward:/login.html";
    }

    @GetMapping("/privacy")
    public String privacyPage() {
        return "forward:/privacy.html";
    }

    @GetMapping("/terms")
    public String termsPage() {
        return "forward:/terms.html";
    }

    @GetMapping("/data-deletion")
    public String dataDeletionPage() {
        return "forward:/data-deletion.html";
    }
}

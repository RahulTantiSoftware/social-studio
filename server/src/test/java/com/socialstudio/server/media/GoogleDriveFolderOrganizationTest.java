package com.socialstudio.server.media;

import com.socialstudio.server.domain.SocialAccount;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;

class GoogleDriveFolderOrganizationTest {

    @Test
    void extractsDedicatedStoryFolderAndFinalSubfolderForFlowVideos() {
        List<String> unixSegments = GoogleDriveStorageService.extractVideoFolderSegments(
                "/workspace/Brainora/google_flow/2026-12_thandi_me_mutton_biryani/final/Thandi_Me_Mutton_Biryani_16x9.mp4",
                SocialAccount.SCOPE_FLOW
        );
        assertEquals(List.of("2026-12_thandi_me_mutton_biryani", "06_Final_Video"), unixSegments);

        List<String> winSegments = GoogleDriveStorageService.extractVideoFolderSegments(
                "D:\\Social Studio\\Brainora\\google_flow\\2026-12_chatur_kisan_jadui_aam\\final\\Chatur_Kisan.mp4",
                SocialAccount.SCOPE_FLOW
        );
        assertEquals(List.of("2026-12_chatur_kisan_jadui_aam", "06_Final_Video"), winSegments);
    }

    @Test
    void extractsDedicatedPerVideoFolderForMotionStudioVideos() {
        List<String> segments = GoogleDriveStorageService.extractVideoFolderSegments(
                "/workspace/RivaanshPrep/output/UPSC_Budget_2026_Explainer.mp4",
                SocialAccount.SCOPE_MOTION
        );
        assertEquals(List.of("UPSC_Budget_2026_Explainer"), segments);
    }

    @Test
    void sanitizesInvalidCharactersAndFormatsFolderUrl() {
        assertEquals("Story_01_Hindi_Final", GoogleDriveStorageService.sanitizeFolderSegment("Story:01/Hindi*Final"));
        assertEquals("https://drive.google.com/drive/folders/abc123", GoogleDriveStorageService.folderUrl("abc123"));
    }

    @Test
    void separatesMotionAndFlowVideosOnSharedGoogleDriveByAncestorFolder() {
        assertEquals("Social Studio", GoogleDriveStorageService.studioRootFolderName(SocialAccount.SCOPE_MOTION));
        assertEquals("Social Studio - Google Flow", GoogleDriveStorageService.studioRootFolderName(SocialAccount.SCOPE_FLOW));

        Map<String, GoogleDriveStorageService.FolderInfo> folders = Map.of(
                "root-motion", new GoogleDriveStorageService.FolderInfo("root-motion", "Social Studio", List.of("drive-root")),
                "motion-topic", new GoogleDriveStorageService.FolderInfo("motion-topic", "2026-12_govt_teachers", List.of("root-motion")),
                "motion-final", new GoogleDriveStorageService.FolderInfo("motion-final", "06_Final_Video", List.of("motion-topic")),
                "root-flow", new GoogleDriveStorageService.FolderInfo("root-flow", "Social Studio - Google Flow", List.of("drive-root")),
                "flow-story", new GoogleDriveStorageService.FolderInfo("flow-story", "2026-12_chatur_kisan", List.of("root-flow")),
                "flow-final", new GoogleDriveStorageService.FolderInfo("flow-final", "06_Final_Video", List.of("flow-story"))
        );

        // Even when driveAcc is tagged MOTION, a video inside "Social Studio - Google Flow" MUST resolve to FLOW
        assertEquals(
                SocialAccount.SCOPE_FLOW,
                GoogleDriveStorageService.resolveScopeFromAncestors(List.of("flow-final"), folders, SocialAccount.SCOPE_MOTION)
        );
        // Even when driveAcc is tagged FLOW, a video inside "Social Studio" MUST resolve to MOTION
        assertEquals(
                SocialAccount.SCOPE_MOTION,
                GoogleDriveStorageService.resolveScopeFromAncestors(List.of("motion-final"), folders, SocialAccount.SCOPE_FLOW)
        );
    }
}

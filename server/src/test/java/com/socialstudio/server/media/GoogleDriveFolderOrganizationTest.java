package com.socialstudio.server.media;

import com.socialstudio.server.domain.SocialAccount;
import org.junit.jupiter.api.Test;

import java.util.List;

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
}

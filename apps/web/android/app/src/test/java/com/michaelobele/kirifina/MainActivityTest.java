package com.michaelobele.kirifina;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class MainActivityTest {

    @Test
    public void localHttpSyncAllowedInDebugBuildsOnly() {
        assertTrue(MainActivity.allowsLocalHttpSync(true));
        assertFalse(MainActivity.allowsLocalHttpSync(false));
    }
}

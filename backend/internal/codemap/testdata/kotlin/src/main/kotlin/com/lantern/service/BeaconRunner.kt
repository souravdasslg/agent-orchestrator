package com.lantern.service

import com.lantern.core.Beacon
import com.lantern.core.makeBeacon
import java.time.Instant

class BeaconRunner {
    fun launch(): Beacon {
        val now = Instant.now()
        return makeBeacon(now.toString())
    }
}

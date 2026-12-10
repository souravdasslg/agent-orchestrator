package com.lantern.core

data class Beacon(val label: String)

fun makeBeacon(name: String): Beacon {
    return Beacon(name)
}

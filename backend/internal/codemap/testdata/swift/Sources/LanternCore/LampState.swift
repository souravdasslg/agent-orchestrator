public struct LampState {
    public let bright: Bool
    public func label() -> String {
        return bright ? "on" : "off"
    }
}

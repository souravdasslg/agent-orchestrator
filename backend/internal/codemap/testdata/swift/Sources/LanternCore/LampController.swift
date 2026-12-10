public class LampController {
    public func currentLabel() -> String {
        let st = LampState(bright: true)
        return st.label()
    }
}

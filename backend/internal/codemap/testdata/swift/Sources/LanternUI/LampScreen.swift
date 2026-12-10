import Foundation
import LanternCore

public struct LampScreen {
    public func render() -> String {
        let ctrl = LampController()
        return ctrl.currentLabel()
    }
}

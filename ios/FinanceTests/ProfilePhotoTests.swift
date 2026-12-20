import UIKit
import XCTest
@testable import Finance

final class ProfilePhotoTests: XCTestCase {
    func testPrepareCropsToCentredSquareAndShrinks() throws {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let wide = UIGraphicsImageRenderer(size: CGSize(width: 1200, height: 800), format: format).image { ctx in
            UIColor.red.setFill(); ctx.fill(CGRect(x: 0, y: 0, width: 1200, height: 800))
        }
        let prepared = try XCTUnwrap(ProfilePhoto.prepare(wide))
        XCTAssertEqual(prepared.image.size, CGSize(width: 512, height: 512))
        XCTAssertEqual(Array(prepared.data.prefix(3)), [0xFF, 0xD8, 0xFF], "JPEG")
        XCTAssertLessThan(prepared.data.count, 1_000_000)
    }

    func testSmallPhotosAreNotUpscaled() throws {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let small = UIGraphicsImageRenderer(size: CGSize(width: 300, height: 400), format: format).image { _ in }
        let prepared = try XCTUnwrap(ProfilePhoto.prepare(small))
        XCTAssertEqual(prepared.image.size, CGSize(width: 300, height: 300))
    }

    func testCacheFileNameKeepsUserAndVersion() {
        XCTAssertEqual(PhotoCache.fileName(for: "/api/profile/photo/ba5N?v=1797"), "ba5N_v_1797.img")
    }
}

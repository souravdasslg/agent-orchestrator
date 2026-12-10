import 'package:lantern_reader/models/book_item.dart';
import '../models/book_item.dart' as rel_book;
import 'package:http/http.dart' as http;

class ShelfService {
  String describeBook(BookItem item) {
    return item.summary();
  }
}

String formatTop() {
  final svc = ShelfService();
  return svc.describeBook(BookItem('Lantern'));
}

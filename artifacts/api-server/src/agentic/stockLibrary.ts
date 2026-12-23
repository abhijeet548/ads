/**
 * The built-in photo library (see stockPhotos.ts): real CC0 / public-domain photos from Wikimedia Commons, each checked
 * by eye (no people's faces, brands, text, building exteriors). Files live in uploads/stock/<id>.jpg; a missing file is
 * fetched again from `url`. Add photos here only with a CC0 / public-domain licence and a source page.
 */
export interface StockEntry { id: string; scene: string; title: string; page: string; licence: string; url: string }

export const STOCK_LIBRARY: StockEntry[] = [
 {
  "id": "3567d163bda1",
  "scene": "living",
  "title": "15A Hanover St interior (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:15A_Hanover_St_interior_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/0/00/15A_Hanover_St_interior_%28Unsplash%29.jpg/1920px-15A_Hanover_St_interior_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "f7a016953814",
  "scene": "living",
  "title": "Breather Montreal interior (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Breather_Montreal_interior_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/b/bc/Breather_Montreal_interior_%28Unsplash%29.jpg/1920px-Breather_Montreal_interior_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "a105b13b7c6f",
  "scene": "living",
  "title": "Budapest Apartment (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Budapest_Apartment_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/c/c3/Budapest_Apartment_%28Unsplash%29.jpg/1920px-Budapest_Apartment_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "5542b789448a",
  "scene": "living",
  "title": "Casual Meeting Room (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Casual_Meeting_Room_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/0/0b/Casual_Meeting_Room_%28Unsplash%29.jpg/1920px-Casual_Meeting_Room_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "37a5c3f1f375",
  "scene": "living",
  "title": "Coffee table corner in a London apartment (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Coffee_table_corner_in_a_London_apartment_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/d/df/Coffee_table_corner_in_a_London_apartment_%28Unsplash%29.jpg/1920px-Coffee_table_corner_in_a_London_apartment_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "9d203670b1c8",
  "scene": "living",
  "title": "Cramped meeting room (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Cramped_meeting_room_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/2/29/Cramped_meeting_room_%28Unsplash%29.jpg/1920px-Cramped_meeting_room_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "d5c956faf2f8",
  "scene": "living",
  "title": "Leather chairs in meeting room (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Leather_chairs_in_meeting_room_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/f/ff/Leather_chairs_in_meeting_room_%28Unsplash%29.jpg/1920px-Leather_chairs_in_meeting_room_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "d5840ab97cbf",
  "scene": "living",
  "title": "Minimal creative interior (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Minimal_creative_interior_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/9/9f/Minimal_creative_interior_%28Unsplash%29.jpg/1920px-Minimal_creative_interior_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "ad88cf92bb71",
  "scene": "living",
  "title": "Round table in a bright room (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Round_table_in_a_bright_room_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a2/Round_table_in_a_bright_room_%28Unsplash%29.jpg/1920px-Round_table_in_a_bright_room_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "f434588649c5",
  "scene": "living",
  "title": "White room decoration (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:White_room_decoration_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/9/93/White_room_decoration_%28Unsplash%29.jpg/1920px-White_room_decoration_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "834d2ca194ec",
  "scene": "living",
  "title": "Bookshelf and blue couch (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Bookshelf_and_blue_couch_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/5/52/Bookshelf_and_blue_couch_%28Unsplash%29.jpg/1920px-Bookshelf_and_blue_couch_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "2a1a30446baf",
  "scene": "living",
  "title": "Coffee tables in front of a comfy sofa (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Coffee_tables_in_front_of_a_comfy_sofa_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/9/9b/Coffee_tables_in_front_of_a_comfy_sofa_%28Unsplash%29.jpg/1920px-Coffee_tables_in_front_of_a_comfy_sofa_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "9c585736d691",
  "scene": "living",
  "title": "Cozy interior with a sofa (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Cozy_interior_with_a_sofa_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/0/02/Cozy_interior_with_a_sofa_%28Unsplash%29.jpg/1920px-Cozy_interior_with_a_sofa_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "05e1afa6eb7f",
  "scene": "living",
  "title": "Furnished living room. (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Furnished_living_room._(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/b/b3/Furnished_living_room._%28Unsplash%29.jpg/1920px-Furnished_living_room._%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "f39a94effd7e",
  "scene": "living",
  "title": "Living room (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Living_room_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/e/ea/Living_room_%28Unsplash%29.jpg/1920px-Living_room_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "fc3f6e534a18",
  "scene": "living",
  "title": "Communal Coworking interior (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Communal_Coworking_interior_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/6/6a/Communal_Coworking_interior_%28Unsplash%29.jpg/1920px-Communal_Coworking_interior_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "ce4541a00b90",
  "scene": "living",
  "title": "Office rest area (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Office_rest_area_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/4/46/Office_rest_area_%28Unsplash%29.jpg/1920px-Office_rest_area_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "c28ecd7b8e4d",
  "scene": "living",
  "title": "Sofa Side Table Kentwood (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Sofa_Side_Table_Kentwood_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/d/d4/Sofa_Side_Table_Kentwood_%28Unsplash%29.jpg/1920px-Sofa_Side_Table_Kentwood_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "ef79f8b26059",
  "scene": "bedroom",
  "title": "Bed + Snake Plant (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Bed_%2B_Snake_Plant_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/1/14/Bed_%2B_Snake_Plant_%28Unsplash%29.jpg/1920px-Bed_%2B_Snake_Plant_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "79cf39ccfeff",
  "scene": "bedroom",
  "title": "Hotel bedroom windows (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Hotel_bedroom_windows_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/2/28/Hotel_bedroom_windows_%28Unsplash%29.jpg/1920px-Hotel_bedroom_windows_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "b4cd512baec9",
  "scene": "kitchen",
  "title": "Blue white kitchen interior (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Blue_white_kitchen_interior_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/2/26/Blue_white_kitchen_interior_%28Unsplash%29.jpg/1920px-Blue_white_kitchen_interior_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "b4cb1f59647a",
  "scene": "kitchen",
  "title": "Kitchen (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Kitchen_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/c/c3/Kitchen_%28Unsplash%29.jpg/1920px-Kitchen_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "1773dc643c06",
  "scene": "pool",
  "title": "Drone pool and deck chairs (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Drone_pool_and_deck_chairs_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/e/e1/Drone_pool_and_deck_chairs_%28Unsplash%29.jpg/1920px-Drone_pool_and_deck_chairs_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "8176d28d6a16",
  "scene": "pool",
  "title": "Exotic swimming pool at sunset (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Exotic_swimming_pool_at_sunset_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/3/3f/Exotic_swimming_pool_at_sunset_%28Unsplash%29.jpg/1920px-Exotic_swimming_pool_at_sunset_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "9b4bafac20ca",
  "scene": "pool",
  "title": "Infinity pool by the sea (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Infinity_pool_by_the_sea_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/7/71/Infinity_pool_by_the_sea_%28Unsplash%29.jpg/1920px-Infinity_pool_by_the_sea_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "0ef94dc71d01",
  "scene": "pool",
  "title": "Red water swimming pool (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Red_water_swimming_pool_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/f/f0/Red_water_swimming_pool_%28Unsplash%29.jpg/1920px-Red_water_swimming_pool_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "e6e981465c3a",
  "scene": "pool",
  "title": "Round infinity pool (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Round_infinity_pool_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/6/6e/Round_infinity_pool_%28Unsplash%29.jpg/1920px-Round_infinity_pool_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "3cd571bc2d81",
  "scene": "pool",
  "title": "Swimming pools at the coast (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Swimming_pools_at_the_coast_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/3/3f/Swimming_pools_at_the_coast_%28Unsplash%29.jpg/1920px-Swimming_pools_at_the_coast_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "07456191380a",
  "scene": "pool",
  "title": "Negombo Beach resort pool (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Negombo_Beach_resort_pool_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/9/9a/Negombo_Beach_resort_pool_%28Unsplash%29.jpg/1920px-Negombo_Beach_resort_pool_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "e7654c9c5184",
  "scene": "gym",
  "title": "Pair of 8kg dumbbells (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Pair_of_8kg_dumbbells_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/e/e5/Pair_of_8kg_dumbbells_%28Unsplash%29.jpg/1920px-Pair_of_8kg_dumbbells_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "5f153d083076",
  "scene": "garden",
  "title": "Bench by a lawn (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Bench_by_a_lawn_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/6/60/Bench_by_a_lawn_%28Unsplash%29.jpg/1920px-Bench_by_a_lawn_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "acf03dfafe61",
  "scene": "garden",
  "title": "Bendigo Creek and Conservatory Gardens, Rosalind Park - Matty Sievers 2015 (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Bendigo_Creek_and_Conservatory_Gardens,_Rosalind_Park_-_Matty_Sievers_2015_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/b/b0/Bendigo_Creek_and_Conservatory_Gardens%2C_Rosalind_Park_-_Matty_Sievers_2015_%28Unsplash%29.jpg/1920px-Bendigo_Creek_and_Conservatory_Gardens%2C_Rosalind_Park_-_Matty_Sievers_2015_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "488569af794a",
  "scene": "garden",
  "title": "Botanical Garden, Genève, Switzerland (Unsplash DiQitn4fXOA)",
  "page": "https://commons.wikimedia.org/wiki/File:Botanical_Garden,_Gen%C3%A8ve,_Switzerland_(Unsplash_DiQitn4fXOA).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/0/09/Botanical_Garden%2C_Gen%C3%A8ve%2C_Switzerland_%28Unsplash_DiQitn4fXOA%29.jpg/1920px-Botanical_Garden%2C_Gen%C3%A8ve%2C_Switzerland_%28Unsplash_DiQitn4fXOA%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "7335f9ceaa3c",
  "scene": "garden",
  "title": "Deep Cut Gardens, Middletown, United States (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Deep_Cut_Gardens,_Middletown,_United_States_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/7/78/Deep_Cut_Gardens%2C_Middletown%2C_United_States_%28Unsplash%29.jpg/1920px-Deep_Cut_Gardens%2C_Middletown%2C_United_States_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "004019ed7d79",
  "scene": "garden",
  "title": "Garden sunflowers (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Garden_sunflowers_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/8/82/Garden_sunflowers_%28Unsplash%29.jpg/1920px-Garden_sunflowers_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "fea0ab5000ef",
  "scene": "clubhouse",
  "title": "Adventure in an empty hotel (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Adventure_in_an_empty_hotel_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/1/15/Adventure_in_an_empty_hotel_%28Unsplash%29.jpg/1920px-Adventure_in_an_empty_hotel_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "c9cc70954394",
  "scene": "clubhouse",
  "title": "Hotel ibis Hong Kong Central and Sheung Wan, Hong Kong (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Hotel_ibis_Hong_Kong_Central_and_Sheung_Wan,_Hong_Kong_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a5/Hotel_ibis_Hong_Kong_Central_and_Sheung_Wan%2C_Hong_Kong_%28Unsplash%29.jpg/1920px-Hotel_ibis_Hong_Kong_Central_and_Sheung_Wan%2C_Hong_Kong_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "dde1df7ea5b6",
  "scene": "clubhouse",
  "title": "Modern wooden house interior (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Modern_wooden_house_interior_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/6/68/Modern_wooden_house_interior_%28Unsplash%29.jpg/1920px-Modern_wooden_house_interior_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "df717dbf614c",
  "scene": "foodcourt",
  "title": "A Window on Urban Dining (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:A_Window_on_Urban_Dining_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/3/3e/A_Window_on_Urban_Dining_%28Unsplash%29.jpg/1920px-A_Window_on_Urban_Dining_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "f5b6c1515b56",
  "scene": "foodcourt",
  "title": "Dining hall (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Dining_hall_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/5/54/Dining_hall_%28Unsplash%29.jpg/1920px-Dining_hall_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "16e4ac154984",
  "scene": "foodcourt",
  "title": "Dining with a view (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Dining_with_a_view_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a1/Dining_with_a_view_%28Unsplash%29.jpg/1920px-Dining_with_a_view_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "cbce95f9c3b9",
  "scene": "foodcourt",
  "title": "Restaurant Patio Furniture (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Restaurant_Patio_Furniture_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/d/dc/Restaurant_Patio_Furniture_%28Unsplash%29.jpg/1920px-Restaurant_Patio_Furniture_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "41f5b1caa4e1",
  "scene": "foodcourt",
  "title": "St. Louis dining decor (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:St._Louis_dining_decor_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/e/ec/St._Louis_dining_decor_%28Unsplash%29.jpg/1920px-St._Louis_dining_decor_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "4a896f5964e5",
  "scene": "cafe",
  "title": "Arched café windows (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Arched_caf%C3%A9_windows_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/d/d7/Arched_caf%C3%A9_windows_%28Unsplash%29.jpg/1920px-Arched_caf%C3%A9_windows_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "aaf91ec169e3",
  "scene": "cafe",
  "title": "Coffee shop (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Coffee_shop_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/5/51/Coffee_shop_%28Unsplash%29.jpg/1920px-Coffee_shop_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "c92d9ac430c5",
  "scene": "cafe",
  "title": "Empty coffee shop interior with wooden table and water skis",
  "page": "https://commons.wikimedia.org/wiki/File:Empty_coffee_shop_interior_with_wooden_table_and_water_skis.jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/c/cb/Empty_coffee_shop_interior_with_wooden_table_and_water_skis.jpg/1920px-Empty_coffee_shop_interior_with_wooden_table_and_water_skis.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "045925460a7d",
  "scene": "cafe",
  "title": "Reading newspaper in a café (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Reading_newspaper_in_a_caf%C3%A9_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/b/b2/Reading_newspaper_in_a_caf%C3%A9_%28Unsplash%29.jpg/1920px-Reading_newspaper_in_a_caf%C3%A9_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "757a9e179c56",
  "scene": "cafe",
  "title": "Water skis in a cozy coffee shop (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Water_skis_in_a_cozy_coffee_shop_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/6/67/Water_skis_in_a_cozy_coffee_shop_%28Unsplash%29.jpg/1920px-Water_skis_in_a_cozy_coffee_shop_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "531614df1373",
  "scene": "office",
  "title": "Bright conference room (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Bright_conference_room_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/f/f4/Bright_conference_room_%28Unsplash%29.jpg/1920px-Bright_conference_room_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "45632622a1b8",
  "scene": "office",
  "title": "Conference room table (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Conference_room_table_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/2/26/Conference_room_table_%28Unsplash%29.jpg/1920px-Conference_room_table_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "3c8c8e1e7824",
  "scene": "office",
  "title": "Large meeting room (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Large_meeting_room_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/2/22/Large_meeting_room_%28Unsplash%29.jpg/1920px-Large_meeting_room_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "b2f50e689671",
  "scene": "office",
  "title": "Minimalist meeting room (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Minimalist_meeting_room_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/f/fa/Minimalist_meeting_room_%28Unsplash%29.jpg/1920px-Minimalist_meeting_room_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "76cc48ed92ac",
  "scene": "office",
  "title": "Neat conference room (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Neat_conference_room_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/9/9d/Neat_conference_room_%28Unsplash%29.jpg/1920px-Neat_conference_room_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "5e90ee5093f0",
  "scene": "office",
  "title": "Quiet meeting room (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Quiet_meeting_room_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/6/6b/Quiet_meeting_room_%28Unsplash%29.jpg/1920px-Quiet_meeting_room_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "034798378de5",
  "scene": "office",
  "title": "Stylish meeting room (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Stylish_meeting_room_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/d/d3/Stylish_meeting_room_%28Unsplash%29.jpg/1920px-Stylish_meeting_room_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "76b6434e6348",
  "scene": "office",
  "title": "Succulents in conference room (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Succulents_in_conference_room_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/c/cb/Succulents_in_conference_room_%28Unsplash%29.jpg/1920px-Succulents_in_conference_room_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "b98222b6930f",
  "scene": "office",
  "title": "White conference room (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:White_conference_room_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/2/2b/White_conference_room_%28Unsplash%29.jpg/1920px-White_conference_room_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "27be9fa32f7e",
  "scene": "office",
  "title": "White minimal interior (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:White_minimal_interior_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/1/1f/White_minimal_interior_%28Unsplash%29.jpg/1920px-White_minimal_interior_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "6f297cb2f2f3",
  "scene": "office",
  "title": "Minimalist office (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Minimalist_office_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ae/Minimalist_office_%28Unsplash%29.jpg/1920px-Minimalist_office_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "a5018c1e7f71",
  "scene": "office",
  "title": "Neglected office plants (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Neglected_office_plants_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/c/cb/Neglected_office_plants_%28Unsplash%29.jpg/1920px-Neglected_office_plants_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "9028dc98f941",
  "scene": "office",
  "title": "Succulent office plants (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Succulent_office_plants_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/9/90/Succulent_office_plants_%28Unsplash%29.jpg/1920px-Succulent_office_plants_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "ed33a6676ed2",
  "scene": "office",
  "title": "White office space (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:White_office_space_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/3/3c/White_office_space_%28Unsplash%29.jpg/1920px-White_office_space_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "32d4b844b2df",
  "scene": "office",
  "title": "Workspace 1 (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Workspace_1_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/e/e9/Workspace_1_%28Unsplash%29.jpg/1920px-Workspace_1_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "1d08d99c6c81",
  "scene": "mall",
  "title": "Spooky abandoned shopping mall (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Spooky_abandoned_shopping_mall_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/e/ed/Spooky_abandoned_shopping_mall_%28Unsplash%29.jpg/1920px-Spooky_abandoned_shopping_mall_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "3e741864d3f7",
  "scene": "pool",
  "title": "Chill out. It's morning (Unsplash)",
  "page": "https://commons.wikimedia.org/wiki/File:Chill_out._It%27s_morning_(Unsplash).jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/d/da/Chill_out._It%27s_morning_%28Unsplash%29.jpg/1920px-Chill_out._It%27s_morning_%28Unsplash%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "8b2f2b49d823",
  "scene": "garden",
  "title": "Beautiful nice grass",
  "page": "https://commons.wikimedia.org/wiki/File:Beautiful_nice_grass.jpg",
  "licence": "Public domain",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/7/7f/Beautiful_nice_grass.jpg/1920px-Beautiful_nice_grass.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 },
 {
  "id": "a857d4afb5f3",
  "scene": "garden",
  "title": "British Isles Fairy Circles Long Shot",
  "page": "https://commons.wikimedia.org/wiki/File:British_Isles_Fairy_Circles_Long_Shot.jpg",
  "licence": "CC0",
  "url": "https://thumb.wikimedia.org/wikipedia/commons/thumb/5/55/British_Isles_Fairy_Circles_Long_Shot.jpg/1920px-British_Isles_Fairy_Circles_Long_Shot.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail"
 }
];
